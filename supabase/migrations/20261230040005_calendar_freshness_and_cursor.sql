-- INT-4: busy times had no age. When the Google sync failed, slots that were
-- taken in the calendar were still offered. A Google-backed company now gets
-- no slots unless its busy times were read within the last two hours.
-- DB-4: the sync walked every company in one run with no cursor, so the ones
-- at the end could be starved. calendar_sync_attempted_at orders the queue.
--
-- Rollback: restore save_calendar_busy and meeting_slots from
-- 20261223110000_booking_and_closing.sql; drop the two booking_settings
-- columns.

alter table public.booking_settings
  add column if not exists calendar_synced_at timestamptz,
  add column if not exists calendar_sync_attempted_at timestamptz;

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
  update public.booking_settings set calendar_synced_at = now() where company_id = _company_id;
  return v_n;
end; $$;
revoke all on function public.save_calendar_busy(uuid,timestamptz,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.save_calendar_busy(uuid,timestamptz,timestamptz,jsonb) to service_role;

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
  -- Unknown calendar is not a free calendar.
  if v_s.provider = 'google' and (v_s.calendar_synced_at is null or v_s.calendar_synced_at < now() - interval '2 hours') then
    return;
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
