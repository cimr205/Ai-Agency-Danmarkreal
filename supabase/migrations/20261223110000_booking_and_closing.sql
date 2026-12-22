-- Meeting Booker and AI Closer: server-side domain logic.
-- Booking: real free slots from the company's working hours minus booked
-- meetings, calendar events and external busy blocks; re-checked under a
-- per-company lock at commit, so two bookings can never overlap. Closing:
-- needs are collected with their source; negotiation computes the discount
-- deterministically from the owner's policy and the offer's floor; a quote is
-- sent with an acceptance link; an invoice is created only from a documented
-- acceptance; paid comes only from a completed payment.
--
-- Rollback: drop functions in this file; drop tables meetings,
-- calendar_busy_blocks, booking_settings.

create table if not exists public.booking_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  timezone text not null default 'Europe/Copenhagen',
  slot_minutes integer not null default 60 check (slot_minutes between 15 and 480),
  buffer_minutes integer not null default 15 check (buffer_minutes between 0 and 240),
  min_notice_hours integer not null default 12 check (min_notice_hours between 0 and 336),
  max_days_ahead integer not null default 30 check (max_days_ahead between 1 and 180),
  working_hours jsonb not null default '{"mon":[["08:00","16:00"]],"tue":[["08:00","16:00"]],"wed":[["08:00","16:00"]],"thu":[["08:00","16:00"]],"fri":[["08:00","15:00"]]}'::jsonb,
  default_location text,
  provider text not null default 'internal' check (provider in ('internal', 'google')),
  calendar_id text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.calendar_busy_blocks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  source text not null default 'google',
  fetched_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists calendar_busy_blocks_company_idx on public.calendar_busy_blocks(company_id, starts_at);

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  journey_id uuid references public.sales_journeys(id) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null,
  purpose text not null check (char_length(purpose) between 2 and 300),
  location text,
  attendee_email text,
  attendee_name text,
  status text not null default 'booked' check (status in ('booked', 'cancelled', 'completed', 'no_show')),
  cancel_reason text,
  outcome_notes text,
  rescheduled_from uuid references public.meetings(id) on delete set null,
  provider text not null default 'internal',
  sync_status text not null default 'not_required' check (sync_status in ('not_required', 'pending', 'synced', 'failed')),
  external_event_id text,
  idempotency_key text not null,
  booked_by text not null check (booked_by in ('ai', 'owner', 'customer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (company_id, idempotency_key)
);
create unique index if not exists meetings_no_same_start_uidx on public.meetings(company_id, starts_at) where status = 'booked';
create index if not exists meetings_company_time_idx on public.meetings(company_id, starts_at);

alter table public.booking_settings enable row level security;
alter table public.calendar_busy_blocks enable row level security;
alter table public.meetings enable row level security;
do $$
declare t text;
begin
  foreach t in array array['booking_settings', 'calendar_busy_blocks', 'meetings'] loop
    execute format('drop policy if exists "members read own company" on public.%I', t);
    execute format('create policy "members read own company" on public.%I for select to authenticated using (company_id = public.get_user_company_id(auth.uid()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create or replace function public.booking_caller_ok(_company_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.role() = 'service_role'
      or (auth.role() = 'authenticated' and public.get_user_company_id(auth.uid()) = _company_id);
$$;
revoke all on function public.booking_caller_ok(uuid) from public, anon;

create or replace function public.save_booking_settings(_settings jsonb)
returns public.booking_settings
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_row public.booking_settings;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can change booking' using errcode = '42501';
  end if;
  if (_settings ? 'timezone') and not exists (select 1 from pg_timezone_names where name = _settings ->> 'timezone') then
    raise exception 'Unknown time zone' using errcode = '22023';
  end if;
  insert into public.booking_settings(company_id, updated_by) values (v_company, auth.uid())
  on conflict (company_id) do nothing;
  update public.booking_settings set
    timezone = coalesce(_settings ->> 'timezone', timezone),
    slot_minutes = coalesce((_settings ->> 'slot_minutes')::integer, slot_minutes),
    buffer_minutes = coalesce((_settings ->> 'buffer_minutes')::integer, buffer_minutes),
    min_notice_hours = coalesce((_settings ->> 'min_notice_hours')::integer, min_notice_hours),
    max_days_ahead = coalesce((_settings ->> 'max_days_ahead')::integer, max_days_ahead),
    working_hours = coalesce(_settings -> 'working_hours', working_hours),
    default_location = coalesce(_settings ->> 'default_location', default_location),
    updated_by = auth.uid(), updated_at = now()
  where company_id = v_company returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.save_booking_settings(jsonb) from public, anon;
grant execute on function public.save_booking_settings(jsonb) to authenticated;

-- Free slots. _ignore_meeting lets a reschedule consider the meeting's own time.
create or replace function public.meeting_slots(
  _company_id uuid, _from timestamptz, _to timestamptz, _limit integer default 20, _ignore_meeting uuid default null
) returns table(starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_s public.booking_settings;
begin
  if not public.booking_caller_ok(_company_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into v_s from public.booking_settings where company_id = _company_id;
  if not found then
    v_s.timezone := 'Europe/Copenhagen'; v_s.slot_minutes := 60; v_s.buffer_minutes := 15; v_s.min_notice_hours := 12;
    v_s.max_days_ahead := 30;
    v_s.working_hours := '{"mon":[["08:00","16:00"]],"tue":[["08:00","16:00"]],"wed":[["08:00","16:00"]],"thu":[["08:00","16:00"]],"fri":[["08:00","15:00"]]}'::jsonb;
  end if;
  return query
  with bounds as (
    select greatest(_from, now() + make_interval(hours => v_s.min_notice_hours)) as lo,
           least(_to, now() + make_interval(days => v_s.max_days_ahead)) as hi
  ), days as (
    select d::date as d from bounds,
      generate_series((lo at time zone v_s.timezone)::date, (hi at time zone v_s.timezone)::date, interval '1 day') d
    where lo < hi
  ), windows as (
    select d, (w ->> 0)::time as st, (w ->> 1)::time as en
      from days, jsonb_array_elements(coalesce(v_s.working_hours -> lower(to_char(d, 'dy')), '[]'::jsonb)) w
  ), cand as (
    select ((d + st) at time zone v_s.timezone) + make_interval(mins => n * v_s.slot_minutes) as s0
      from windows,
           generate_series(0, greatest(-1, floor(extract(epoch from (en - st)) / 60 / v_s.slot_minutes)::integer - 1)) n
  )
  select c.s0, c.s0 + make_interval(mins => v_s.slot_minutes)
    from cand c, bounds b
   where c.s0 >= b.lo and c.s0 + make_interval(mins => v_s.slot_minutes) <= b.hi
     and not exists (
       select 1 from public.meetings m
        where m.company_id = _company_id and m.status = 'booked' and m.id is distinct from _ignore_meeting
          and tstzrange(m.starts_at - make_interval(mins => v_s.buffer_minutes), m.ends_at + make_interval(mins => v_s.buffer_minutes))
              && tstzrange(c.s0, c.s0 + make_interval(mins => v_s.slot_minutes)))
     and not exists (
       select 1 from public.calendar_events e
        where e.company_id = _company_id
          and tstzrange(e.start_time, e.end_time) && tstzrange(c.s0, c.s0 + make_interval(mins => v_s.slot_minutes)))
     and not exists (
       select 1 from public.calendar_busy_blocks k
        where k.company_id = _company_id
          and tstzrange(k.starts_at, k.ends_at) && tstzrange(c.s0, c.s0 + make_interval(mins => v_s.slot_minutes)))
   order by c.s0
   limit greatest(1, least(coalesce(_limit, 20), 200));
end; $$;
revoke all on function public.meeting_slots(uuid,timestamptz,timestamptz,integer,uuid) from public, anon;
grant execute on function public.meeting_slots(uuid,timestamptz,timestamptz,integer,uuid) to authenticated, service_role;

create or replace function public.book_meeting(
  _company_id uuid, _customer_id uuid, _starts_at timestamptz, _purpose text, _idempotency_key text,
  _location text default null, _attendee_email text default null, _attendee_name text default null,
  _booked_by text default 'ai', _rescheduled_from uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_s public.booking_settings;
  v_existing public.meetings;
  v_slot record;
  v_id uuid;
  v_journey uuid;
begin
  if not public.booking_caller_ok(_company_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if nullif(trim(coalesce(_idempotency_key, '')), '') is null then raise exception 'Idempotency key required' using errcode = '22023'; end if;
  if not exists (select 1 from public.customers where id = _customer_id and company_id = _company_id) then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;
  select * into v_existing from public.meetings where company_id = _company_id and idempotency_key = _idempotency_key;
  if found then return jsonb_build_object('booked', v_existing.status = 'booked', 'meeting_id', v_existing.id, 'replay', true); end if;

  -- Serialise bookings per company, then re-check the slot inside the lock.
  perform pg_advisory_xact_lock(hashtextextended('meetings:' || _company_id::text, 0));
  select * into v_slot from public.meeting_slots(_company_id, _starts_at, _starts_at + interval '1 day', 1, _rescheduled_from)
   where starts_at = _starts_at;
  if not found then
    return jsonb_build_object('booked', false, 'reason', 'slot_unavailable',
      'alternatives', coalesce((select jsonb_agg(s.starts_at) from public.meeting_slots(_company_id, _starts_at - interval '1 day', _starts_at + interval '7 days', 3, _rescheduled_from) s), '[]'::jsonb));
  end if;
  select * into v_s from public.booking_settings where company_id = _company_id;
  select id into v_journey from public.sales_journeys where company_id = _company_id and customer_id = _customer_id;

  insert into public.meetings(company_id, customer_id, journey_id, starts_at, ends_at, timezone, purpose, location, attendee_email,
    attendee_name, provider, sync_status, idempotency_key, booked_by, rescheduled_from)
  values (_company_id, _customer_id, v_journey, v_slot.starts_at, v_slot.ends_at, coalesce(v_s.timezone, 'Europe/Copenhagen'),
    left(_purpose, 300), coalesce(_location, v_s.default_location), nullif(lower(trim(_attendee_email)), ''), _attendee_name,
    coalesce(v_s.provider, 'internal'), case when coalesce(v_s.provider, 'internal') = 'google' then 'pending' else 'not_required' end,
    _idempotency_key, _booked_by, _rescheduled_from)
  returning id into v_id;

  if v_journey is not null then
    update public.sales_journeys set meeting_id = v_id, updated_at = now() where id = v_journey;
    perform public.journey_apply(v_journey, 'meeting_booked', 'meeting.booked', case when _booked_by = 'customer' then 'customer' else 'ai' end,
      jsonb_build_object('ref', 'meeting:' || v_id, 'starts_at', v_slot.starts_at));
    -- Re-plan with the meeting known (follow-up after it ends).
    update public.sales_journeys set next_action = 'booking.follow_up', next_action_at = v_slot.ends_at
     where id = v_journey and stage = 'meeting_booked';
  end if;
  perform public.emit_workspace_event(_company_id, 'meeting.booked', 'meeting-booker', 'meeting', v_id::text,
    jsonb_build_object('customer_id', _customer_id, 'starts_at', v_slot.starts_at, 'ends_at', v_slot.ends_at, 'rescheduled_from', _rescheduled_from),
    null::uuid, 'meeting-booked:' || v_id);
  return jsonb_build_object('booked', true, 'meeting_id', v_id, 'starts_at', v_slot.starts_at, 'ends_at', v_slot.ends_at);
end; $$;
revoke all on function public.book_meeting(uuid,uuid,timestamptz,text,text,text,text,text,text,uuid) from public, anon;
grant execute on function public.book_meeting(uuid,uuid,timestamptz,text,text,text,text,text,text,uuid) to authenticated, service_role;

create or replace function public.reschedule_meeting(_meeting_id uuid, _new_starts_at timestamptz, _idempotency_key text, _by text default 'ai')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_m public.meetings; v_res jsonb;
begin
  select * into v_m from public.meetings where id = _meeting_id;
  if not found or not public.booking_caller_ok(v_m.company_id) then raise exception 'Meeting not found' using errcode = 'P0002'; end if;
  if v_m.status <> 'booked' then
    -- A replay after the move: return the new booking.
    if exists (select 1 from public.meetings where company_id = v_m.company_id and idempotency_key = _idempotency_key) then
      return public.book_meeting(v_m.company_id, v_m.customer_id, _new_starts_at, v_m.purpose, _idempotency_key);
    end if;
    raise exception 'Only a booked meeting can be moved' using errcode = '55000';
  end if;
  v_res := public.book_meeting(v_m.company_id, v_m.customer_id, _new_starts_at, v_m.purpose, _idempotency_key,
    v_m.location, v_m.attendee_email, v_m.attendee_name, _by, v_m.id);
  if coalesce((v_res ->> 'booked')::boolean, false) then
    update public.meetings set status = 'cancelled', cancel_reason = 'rescheduled', updated_at = now(),
      sync_status = case when provider = 'google' then 'pending' else sync_status end
     where id = v_m.id;
  end if;
  return v_res;
end; $$;
revoke all on function public.reschedule_meeting(uuid,timestamptz,text,text) from public, anon;
grant execute on function public.reschedule_meeting(uuid,timestamptz,text,text) to authenticated, service_role;

create or replace function public.cancel_meeting(_meeting_id uuid, _reason text, _by text default 'customer')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_m public.meetings;
begin
  select * into v_m from public.meetings where id = _meeting_id for update;
  if not found or not public.booking_caller_ok(v_m.company_id) then raise exception 'Meeting not found' using errcode = 'P0002'; end if;
  if v_m.status = 'cancelled' then return jsonb_build_object('cancelled', true, 'replay', true); end if;
  if v_m.status <> 'booked' then raise exception 'Only a booked meeting can be cancelled' using errcode = '55000'; end if;
  update public.meetings set status = 'cancelled', cancel_reason = left(coalesce(_reason, 'cancelled'), 300), updated_at = now(),
    sync_status = case when provider = 'google' then 'pending' else sync_status end
   where id = v_m.id;
  -- The journey keeps its stage but the booker offers new times.
  update public.sales_journeys set next_action = 'booking.propose', next_action_at = now(), meeting_id = null, blocked_reason = null, updated_at = now()
   where id = v_m.journey_id and stage = 'meeting_booked';
  update public.control_room_requests set status = 'expired', decided_at = now()
   where company_id = v_m.company_id and dedupe_key = 'meeting-outcome:' || v_m.id and status = 'open';
  insert into public.sales_journey_steps(journey_id, company_id, from_stage, to_stage, action, actor, evidence)
  select v_m.journey_id, v_m.company_id, j.stage, j.stage, 'meeting.cancelled', case when _by in ('owner', 'customer') then _by else 'ai' end,
         jsonb_build_object('meeting_id', v_m.id, 'reason', _reason)
    from public.sales_journeys j where j.id = v_m.journey_id;
  perform public.emit_workspace_event(v_m.company_id, 'meeting.cancelled', 'meeting-booker', 'meeting', v_m.id::text,
    jsonb_build_object('reason', _reason, 'by', _by), null::uuid, 'meeting-cancelled:' || v_m.id);
  return jsonb_build_object('cancelled', true);
end; $$;
revoke all on function public.cancel_meeting(uuid,text,text) from public, anon;
grant execute on function public.cancel_meeting(uuid,text,text) to authenticated, service_role;

create or replace function public.complete_meeting(_meeting_id uuid, _outcome text, _notes text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_m public.meetings;
begin
  select * into v_m from public.meetings where id = _meeting_id for update;
  if not found or not public.booking_caller_ok(v_m.company_id) then raise exception 'Meeting not found' using errcode = 'P0002'; end if;
  if _outcome not in ('held', 'no_show') then raise exception 'Outcome must be held or no_show' using errcode = '22023'; end if;
  if v_m.status in ('completed', 'no_show') then return jsonb_build_object('replay', true, 'status', v_m.status); end if;
  if v_m.status <> 'booked' then raise exception 'Meeting is not booked' using errcode = '55000'; end if;
  update public.meetings set status = case when _outcome = 'held' then 'completed' else 'no_show' end,
    outcome_notes = left(_notes, 2000), updated_at = now() where id = v_m.id;
  if v_m.journey_id is not null then
    if _outcome = 'held' then
      perform public.journey_apply(v_m.journey_id, 'opportunity', 'meeting.held', 'owner', jsonb_build_object('ref', 'meeting:' || v_m.id));
    else
      update public.sales_journeys set next_action = 'booking.propose', next_action_at = now() + interval '1 hour', meeting_id = null,
        blocked_reason = null, updated_at = now()
       where id = v_m.journey_id;
    end if;
  end if;
  -- The owner answered the question the booker asked.
  update public.control_room_requests set status = 'expired', decided_at = now(), decided_by = auth.uid()
   where company_id = v_m.company_id and dedupe_key = 'meeting-outcome:' || v_m.id and status = 'open';
  return jsonb_build_object('status', case when _outcome = 'held' then 'completed' else 'no_show' end);
end; $$;
revoke all on function public.complete_meeting(uuid,text,text) from public, anon;
grant execute on function public.complete_meeting(uuid,text,text) to authenticated, service_role;

create or replace function public.record_meeting_sync(_meeting_id uuid, _ok boolean, _external_event_id text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.meetings set sync_status = case when _ok then 'synced' else 'failed' end,
    external_event_id = coalesce(_external_event_id, external_event_id), updated_at = now()
   where id = _meeting_id;
end; $$;
revoke all on function public.record_meeting_sync(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.record_meeting_sync(uuid,boolean,text) to service_role;

create or replace function public.save_calendar_busy(_company_id uuid, _from timestamptz, _to timestamptz, _busy jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  delete from public.calendar_busy_blocks where company_id = _company_id and starts_at < _to and ends_at > _from;
  insert into public.calendar_busy_blocks(company_id, starts_at, ends_at, source)
  select _company_id, (b ->> 'start')::timestamptz, (b ->> 'end')::timestamptz, 'google'
    from jsonb_array_elements(coalesce(_busy, '[]'::jsonb)) b
   where (b ->> 'end')::timestamptz > (b ->> 'start')::timestamptz;
  get diagnostics v_n = row_count;
  return v_n;
end; $$;
revoke all on function public.save_calendar_busy(uuid,timestamptz,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.save_calendar_busy(uuid,timestamptz,timestamptz,jsonb) to service_role;

-- ── closing ──────────────────────────────────────────────────────────────
-- Needs the customer told us, each with its source message. When the chosen
-- offer's required needs are all known the journey moves to needs_known.
create or replace function public.record_journey_needs(_journey_id uuid, _facts jsonb, _source_ref text, _offer_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_j public.sales_journeys;
  v_offer public.tenant_offers;
  v_needs jsonb;
  v_missing text[];
  k text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_j from public.sales_journeys where id = _journey_id for update;
  if not found then raise exception 'Journey not found' using errcode = 'P0002'; end if;
  if _offer_id is not null then
    if not exists (select 1 from public.tenant_offers where id = _offer_id and company_id = v_j.company_id and status = 'approved') then
      raise exception 'Offer is not an approved offer of this workspace' using errcode = '42501';
    end if;
    v_j.offer_id := _offer_id;
  end if;
  v_needs := v_j.needs;
  for k in select jsonb_object_keys(coalesce(_facts, '{}'::jsonb)) loop
    if k !~ '^[a-z][a-z0-9_]{0,40}$' then continue; end if;
    v_needs := v_needs || jsonb_build_object(k, jsonb_build_object('value', _facts -> k, 'source', _source_ref, 'at', now()));
  end loop;
  update public.sales_journeys set needs = v_needs, offer_id = v_j.offer_id, updated_at = now() where id = _journey_id;
  if v_j.offer_id is not null then
    select * into v_offer from public.tenant_offers where id = v_j.offer_id;
    select coalesce(array_agg(n), '{}') into v_missing from unnest(v_offer.required_needs) n where not (v_needs ? n);
    if cardinality(v_missing) = 0 then
      perform public.journey_apply(_journey_id, 'needs_known', 'closer.needs_known', 'ai', jsonb_build_object('ref', _source_ref));
    end if;
  else
    v_missing := array['offer'];
  end if;
  return jsonb_build_object('needs', v_needs, 'missing', to_jsonb(v_missing), 'offer_id', v_j.offer_id);
end; $$;
revoke all on function public.record_journey_needs(uuid,jsonb,text,uuid) from public, anon, authenticated;
grant execute on function public.record_journey_needs(uuid,jsonb,text,uuid) to service_role;

create or replace function public.issue_quote_link_internal(_quote public.quotes, _token_hash text, _valid_days integer, _actor uuid)
returns public.quote_acceptance_links
language plpgsql security definer set search_path = public as $$
declare v_row public.quote_acceptance_links;
begin
  update public.quote_acceptance_links set revoked_at = now() where quote_id = _quote.id and used_at is null and revoked_at is null;
  insert into public.quote_acceptance_links(company_id, quote_id, token_hash, quote_version, content_hash, expires_at, created_by)
  values (_quote.company_id, _quote.id, lower(_token_hash), _quote.version, public.quote_content_hash(_quote),
          least(now() + make_interval(days => greatest(1, least(coalesce(_valid_days, 30), 90))),
                coalesce((_quote.valid_until + 1)::timestamptz, 'infinity')), _actor)
  returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.issue_quote_link_internal(public.quotes,text,integer,uuid) from public, anon, authenticated, service_role;

-- Sends a draft quote: status sent plus a fresh acceptance link. The token
-- itself never reaches the database, only its sha256.
create or replace function public.ai_send_quote(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_q.status = 'sent' then
    return jsonb_build_object('sent', true, 'replay', true, 'quote_id', v_q.id);
  end if;
  if v_q.status <> 'draft' then raise exception 'Only a draft quote can be sent' using errcode = '55000'; end if;
  if v_q.valid_until is not null and v_q.valid_until < current_date then raise exception 'The quote has expired' using errcode = '55000'; end if;
  update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()), version = version + 1, updated_at = now()
   where id = v_q.id returning * into v_q;
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  return jsonb_build_object('sent', true, 'quote_id', v_q.id, 'total', v_q.total, 'link_id', v_link.id, 'expires_at', v_link.expires_at);
end; $$;
revoke all on function public.ai_send_quote(uuid,uuid,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_send_quote(uuid,uuid,text,uuid,integer) to service_role;

-- A sent quote whose mail did not go out gets a fresh link (the old token was never delivered).
create or replace function public.ai_reissue_quote_link(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_q.status <> 'sent' then raise exception 'Only a sent quote gets a new link' using errcode = '55000'; end if;
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  return jsonb_build_object('link_id', v_link.id, 'quote_id', v_q.id);
end; $$;
revoke all on function public.ai_reissue_quote_link(uuid,uuid,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_reissue_quote_link(uuid,uuid,text,uuid,integer) to service_role;

-- Negotiation without guesswork: the discount the closer may give is the
-- smallest of what the customer asked, the owner's policy cap and what the
-- offer's floor price allows. A bigger ask is answered with the best allowed
-- counter or, at the limit, left to the owner.
create or replace function public.negotiate_quote(_company_id uuid, _quote_id uuid, _requested_discount_pct numeric, _actor uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_q public.quotes;
  v_line jsonb;
  v_offer public.tenant_offers;
  v_current numeric;
  v_policy_cap numeric;
  v_floor_cap numeric;
  v_allowed numeric;
  v_new jsonb;
  v_journey uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if _requested_discount_pct is null or _requested_discount_pct <= 0 or _requested_discount_pct > 100 then
    raise exception 'Requested discount must be between 0 and 100' using errcode = '22023';
  end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_q.status not in ('sent', 'draft') then raise exception 'Only an open quote can be negotiated' using errcode = '55000'; end if;
  v_line := v_q.lines -> 0;
  if v_line is null or v_line ->> 'offer_id' is null then
    return jsonb_build_object('outcome', 'needs_owner', 'reason', 'quote_not_from_offer');
  end if;
  select * into v_offer from public.tenant_offers where id = (v_line ->> 'offer_id')::uuid and company_id = _company_id;
  if not found or v_offer.status <> 'approved' or v_offer.unit_price is null then
    return jsonb_build_object('outcome', 'needs_owner', 'reason', 'offer_not_approved');
  end if;
  v_current := coalesce((v_line ->> 'discount_pct')::numeric, 0);
  select max_discount_pct into v_policy_cap from public.ai_action_policies
   where company_id = _company_id and action_name = 'quote.create' and status = 'active'
     and valid_from <= now() and (valid_until is null or valid_until > now());
  v_policy_cap := coalesce(v_policy_cap, 0);
  v_floor_cap := case when v_offer.min_unit_price is null then 100
                      else floor((1 - v_offer.min_unit_price / v_offer.unit_price) * 1000) / 10 end;
  v_allowed := least(_requested_discount_pct, v_policy_cap, v_floor_cap);
  if v_allowed <= v_current then
    return jsonb_build_object('outcome', 'at_limit', 'current_discount_pct', v_current,
      'policy_cap', v_policy_cap, 'floor_cap', v_floor_cap, 'quote_id', v_q.id, 'total', v_q.total);
  end if;

  select id into v_journey from public.sales_journeys where company_id = _company_id and customer_id = coalesce(v_q.customer_id, v_q.lead_id);
  if v_journey is not null then
    perform public.journey_apply(v_journey, 'negotiating', 'closer.negotiated', 'ai',
      jsonb_build_object('ref', 'negotiation:' || v_q.id || ':' || v_allowed, 'requested', _requested_discount_pct, 'allowed', v_allowed));
  end if;
  update public.quotes set status = 'cancelled', updated_at = now(), version = version + 1 where id = v_q.id;
  update public.quote_acceptance_links set revoked_at = now() where quote_id = v_q.id and used_at is null and revoked_at is null;
  v_new := public.ai_create_quote(_company_id, _actor, v_offer.id, (v_line ->> 'quantity')::numeric, v_allowed,
    coalesce(v_q.customer_id, v_q.lead_id), v_q.deal_id, 30);
  return jsonb_build_object('outcome', case when v_allowed < _requested_discount_pct then 'counter' else 'revised' end,
    'discount_pct', v_allowed, 'requested_pct', _requested_discount_pct, 'previous_quote_id', v_q.id,
    'quote_id', v_new ->> 'quote_id', 'total', (v_new ->> 'total')::numeric, 'currency', v_new ->> 'currency');
end; $$;
revoke all on function public.negotiate_quote(uuid,uuid,numeric,uuid) from public, anon, authenticated;
grant execute on function public.negotiate_quote(uuid,uuid,numeric,uuid) to service_role;

-- Invoice only from a documented acceptance of exactly this quote.
create or replace function public.ai_invoice_from_quote(_company_id uuid, _quote_id uuid, _actor uuid, _due_days integer default 14)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_customer uuid; v_invoice uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_q.converted_invoice_id is not null then
    return jsonb_build_object('invoice_id', v_q.converted_invoice_id, 'replay', true);
  end if;
  if v_q.status <> 'accepted' or not exists (select 1 from public.quote_acceptances a where a.quote_id = v_q.id) then
    raise exception 'Only a documented acceptance creates an invoice' using errcode = '55000';
  end if;
  v_customer := coalesce(v_q.customer_id, v_q.lead_id);
  insert into public.invoices(company_id, customer_id, invoice_number, amount, status, due_date, notes, created_by, lines,
                              subtotal, vat_rate, vat_amount, quote_id)
  values (_company_id, v_customer, 'AI-' || to_char(now(), 'YYYYMMDD') || '-' || left(replace(v_q.id::text, '-', ''), 8),
          v_q.total, 'draft', current_date + greatest(1, least(coalesce(_due_days, 14), 90)), v_q.notes, _actor, v_q.lines,
          v_q.subtotal, v_q.vat_rate, v_q.vat_amount, v_q.id)
  returning id into v_invoice;
  update public.quotes set converted_invoice_id = v_invoice, customer_id = v_customer, version = version + 1, updated_at = now()
   where id = v_q.id;
  return jsonb_build_object('invoice_id', v_invoice, 'amount', v_q.total);
end; $$;
revoke all on function public.ai_invoice_from_quote(uuid,uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_invoice_from_quote(uuid,uuid,uuid,integer) to service_role;

-- A payment link was sent; paid still only comes from a completed payment.
create or replace function public.mark_invoice_payment_requested(_company_id uuid, _invoice_id uuid, _provider text, _provider_ref text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_i public.invoices; v_journey uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_i from public.invoices where id = _invoice_id and company_id = _company_id;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  if v_i.status::text = 'draft' then
    update public.invoices set status = 'sent', updated_at = now(), version = version + 1 where id = v_i.id;
  end if;
  select id into v_journey from public.sales_journeys where company_id = _company_id and customer_id = v_i.customer_id;
  if v_journey is not null then
    perform public.journey_apply(v_journey, 'payment_pending', 'payment.requested', 'ai',
      jsonb_build_object('ref', 'payment-request:' || _invoice_id, 'provider', _provider, 'provider_ref', _provider_ref));
  end if;
  return jsonb_build_object('requested', true, 'invoice_id', _invoice_id, 'provider', _provider);
end; $$;
revoke all on function public.mark_invoice_payment_requested(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.mark_invoice_payment_requested(uuid,uuid,text,text) to service_role;

create or replace function public.record_invoice_payment_failure(_company_id uuid, _invoice_id uuid, _reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_customer uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select customer_id into v_customer from public.invoices where id = _invoice_id and company_id = _company_id;
  if v_customer is null then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  perform public.journey_event(_company_id, v_customer, 'payment_failed', 'payment.failed', 'provider',
    jsonb_build_object('ref', 'payment-failed:' || _invoice_id || ':' || now(), 'reason', left(_reason, 300)));
end; $$;
revoke all on function public.record_invoice_payment_failure(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.record_invoice_payment_failure(uuid,uuid,text) to service_role;

-- Owner edits of the closer's rules on an offer.
create or replace function public.save_offer_sales_rules(_offer_id uuid, _requires_meeting boolean, _required_needs text[], _objection_answers jsonb)
returns public.tenant_offers
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_row public.tenant_offers;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can change sales rules' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(coalesce(_required_needs, '{}')) n where n !~ '^[a-z][a-z0-9_]{0,40}$') then
    raise exception 'Invalid need key' using errcode = '22023';
  end if;
  if _objection_answers is not null and jsonb_typeof(_objection_answers) <> 'object' then
    raise exception 'Objection answers must be an object' using errcode = '22023';
  end if;
  update public.tenant_offers set requires_meeting = coalesce(_requires_meeting, requires_meeting),
    required_needs = coalesce(_required_needs, required_needs), objection_answers = coalesce(_objection_answers, objection_answers),
    updated_at = now()
   where id = _offer_id and company_id = v_company returning * into v_row;
  if not found then raise exception 'Offer not found' using errcode = 'P0002'; end if;
  return v_row;
end; $$;
revoke all on function public.save_offer_sales_rules(uuid,boolean,text[],jsonb) from public, anon;
grant execute on function public.save_offer_sales_rules(uuid,boolean,text[],jsonb) to authenticated;
