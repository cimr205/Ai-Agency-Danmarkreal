-- Flexii phone-number verification for the Cold Caller.
--
-- A seller who has paired a phone (QR flow, phone_devices) proves access to
-- their own mobile number by calling AI Agency Danmark's shared verification
-- line (a plain Flexii subscription answered by a human operator). The
-- operator calls back from that line to exactly the number registered here
-- and reads out a short one-time code; only the seller's own logged-in session
-- can redeem it. The operator cannot mark anyone verified.
--
-- Code hashes are HMAC-SHA256 values computed in the phone-verification edge
-- function with a pepper that lives only in the function's environment
-- (PHONE_VERIFICATION_CODE_PEPPER), so a leaked database row cannot be brute
-- forced offline against the 10^6 code space.
--
-- Every CRM call command now requires a valid verification for the device it
-- is sent to, an active membership with a calling role, and a lead/customer in
-- the caller's company. The phone number is read from the CRM row, never from
-- the client.

-- ---------------------------------------------------------------------------
-- Configuration and operators (platform level, not tenant data)
-- ---------------------------------------------------------------------------

create table if not exists public.phone_verification_settings (
  id boolean primary key default true check (id),
  verification_line_e164 text check (verification_line_e164 is null or verification_line_e164 ~ '^\+[0-9]{8,15}$'),
  line_label text not null default 'Flexii',
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.phone_verification_operators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text,
  granted_at timestamptz not null default now()
);

alter table public.phone_verification_settings enable row level security;
alter table public.phone_verification_operators enable row level security;
revoke all on table public.phone_verification_settings from anon, authenticated;
revoke all on table public.phone_verification_operators from anon, authenticated;

-- An operator must be a platform system_admin AND be explicitly listed.
create or replace function public.is_phone_verification_operator(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _user_id is not null
    and exists (select 1 from public.phone_verification_operators o where o.user_id = _user_id)
    and exists (select 1 from public.user_roles r where r.user_id = _user_id and r.role = 'system_admin')
$$;

revoke all on function public.is_phone_verification_operator(uuid) from public, anon, authenticated;

create or replace function public.current_user_is_phone_verification_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_phone_verification_operator(auth.uid())
$$;

revoke all on function public.current_user_is_phone_verification_operator() from public, anon;
grant execute on function public.current_user_is_phone_verification_operator() to authenticated;

-- Calling roles. readonly and partner members cannot place sales calls; an
-- inactive employee has no company (get_user_company_id returns null).
create or replace function public.can_place_sales_calls(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _user_id is not null
    and public.get_user_company_id(_user_id) is not null
    and exists (
      select 1 from public.user_roles r
      where r.user_id = _user_id
        and r.role in ('owner', 'company_admin', 'manager', 'employee')
        and (r.company_id is null or r.company_id = public.get_user_company_id(_user_id))
    )
$$;

revoke all on function public.can_place_sales_calls(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Verification requests / verified bindings
-- ---------------------------------------------------------------------------

create table if not exists public.phone_number_verifications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null references public.phone_devices(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^\+[0-9]{8,15}$'),
  reference text not null check (reference ~ '^AAD-[A-Z0-9]{4}$'),
  session_id text,
  status text not null default 'awaiting_call'
    check (status in ('awaiting_call', 'callback_in_progress', 'verified', 'cancelled', 'expired', 'failed', 'revoked')),
  request_expires_at timestamptz not null,
  code_hash text,
  code_expires_at timestamptz,
  code_attempts integer not null default 0,
  codes_issued integer not null default 0,
  operator_id uuid,
  callback_started_at timestamptz,
  verified_at timestamptz,
  verified_via_line text,
  ended_at timestamptz,
  end_reason text,
  revoked_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists phone_verifications_open_reference_idx
  on public.phone_number_verifications (reference) where status in ('awaiting_call', 'callback_in_progress');
create unique index if not exists phone_verifications_one_open_per_user_idx
  on public.phone_number_verifications (user_id) where status in ('awaiting_call', 'callback_in_progress');
create unique index if not exists phone_verifications_one_verified_per_device_idx
  on public.phone_number_verifications (device_id) where status = 'verified';
create index if not exists phone_verifications_queue_idx
  on public.phone_number_verifications (status, created_at) where status in ('awaiting_call', 'callback_in_progress');
create index if not exists phone_verifications_user_created_idx
  on public.phone_number_verifications (user_id, created_at desc);
create index if not exists phone_verifications_company_idx
  on public.phone_number_verifications (company_id, status);

alter table public.phone_number_verifications enable row level security;
-- No direct table access at all: every read goes through the RPCs below, so
-- code hashes and other tenants' numbers are never exposed over PostgREST.
revoke all on table public.phone_number_verifications from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Call commands: kind, verification binding and honest statuses
-- ---------------------------------------------------------------------------

alter table public.phone_call_commands
  add column if not exists kind text not null default 'lead_call',
  add column if not exists verification_id uuid references public.phone_number_verifications(id) on delete set null,
  add column if not exists dialer_opened_at timestamptz;

do $$
declare v_constraint record;
begin
  for v_constraint in
    select conname from pg_constraint
    where conrelid = 'public.phone_call_commands'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) ilike '%status%' or pg_get_constraintdef(oid) ilike '%kind%')
  loop
    execute format('alter table public.phone_call_commands drop constraint %I', v_constraint.conname);
  end loop;
end $$;

alter table public.phone_call_commands
  add constraint phone_call_commands_status_check check (status in (
    'queued', 'delivered', 'acknowledged', 'awaiting_confirmation', 'dialer_opened',
    'ringing', 'connected', 'completed', 'failed', 'rejected', 'cancelled', 'expired')),
  add constraint phone_call_commands_kind_check check (kind in ('lead_call', 'verification_call'));

create index if not exists phone_commands_user_lead_active_idx
  on public.phone_call_commands (user_id, lead_id, created_at desc)
  where status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation', 'dialer_opened');

-- Manually entered outcomes are marked as such.
alter table public.power_dialer_calls
  add column if not exists outcome_source text not null default 'manual';
do $$
begin
  alter table public.power_dialer_calls
    add constraint power_dialer_calls_outcome_source_check check (outcome_source in ('manual', 'observed'));
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.mask_phone_e164(p_phone text)
returns text
language sql
immutable
as $$
  select case when p_phone is null then null
    when length(p_phone) <= 4 then p_phone
    else left(p_phone, 3) || repeat('•', greatest(length(p_phone) - 5, 0)) || right(p_phone, 2) end
$$;

create or replace function public.expire_phone_verifications()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.phone_number_verifications
  set status = 'expired', ended_at = now(), end_reason = coalesce(end_reason, 'request_expired'),
      code_hash = null, updated_at = now()
  where status in ('awaiting_call', 'callback_in_progress')
    and request_expires_at < now()
    and (code_expires_at is null or code_expires_at < now());
end;
$$;

revoke all on function public.expire_phone_verifications() from public, anon, authenticated;

create or replace function public.phone_verification_payload(v public.phone_number_verifications)
returns jsonb
language sql
stable
as $$
  select case when v.id is null then null else jsonb_build_object(
    'id', v.id,
    'device_id', v.device_id,
    'status', v.status,
    'phone_e164', v.phone_e164,
    'reference', v.reference,
    'request_expires_at', v.request_expires_at,
    'code_issued', v.code_hash is not null,
    'code_expires_at', v.code_expires_at,
    'attempts_left', greatest(0, 5 - v.code_attempts),
    'verified_at', v.verified_at,
    'end_reason', v.end_reason,
    'created_at', v.created_at
  ) end
$$;

revoke all on function public.phone_verification_payload(public.phone_number_verifications) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Seller RPCs
-- ---------------------------------------------------------------------------

create or replace function public.get_phone_verification_status(p_device_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_settings public.phone_verification_settings%rowtype;
  v_open public.phone_number_verifications%rowtype;
  v_verified public.phone_number_verifications%rowtype;
  v_last public.phone_number_verifications%rowtype;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  perform public.expire_phone_verifications();
  select * into v_settings from public.phone_verification_settings where id;

  select * into v_open from public.phone_number_verifications
  where user_id = auth.uid() and company_id = v_company_id and status in ('awaiting_call', 'callback_in_progress')
  order by created_at desc limit 1;

  select v.* into v_verified from public.phone_number_verifications v
  join public.phone_devices d on d.id = v.device_id and d.revoked_at is null
  where v.user_id = auth.uid() and v.company_id = v_company_id and v.status = 'verified'
    and (p_device_id is null or v.device_id = p_device_id)
  order by v.verified_at desc limit 1;

  select * into v_last from public.phone_number_verifications
  where user_id = auth.uid() and company_id = v_company_id
    and (p_device_id is null or device_id = p_device_id)
  order by created_at desc limit 1;

  return jsonb_build_object(
    'configured', v_settings.verification_line_e164 is not null,
    'verification_line', v_settings.verification_line_e164,
    'line_label', coalesce(v_settings.line_label, 'Flexii'),
    'can_place_calls', public.can_place_sales_calls(auth.uid()),
    'open_request', public.phone_verification_payload(v_open),
    'verified', public.phone_verification_payload(v_verified),
    'last_request', public.phone_verification_payload(v_last)
  );
end;
$$;

create or replace function public.create_phone_verification_request(p_device_id uuid, p_phone_number text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_line text;
  v_phone text := public.normalize_phone_number(p_phone_number);
  v_reference text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_row public.phone_number_verifications%rowtype;
  v_attempt integer := 0;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not public.can_place_sales_calls(auth.uid()) then
    raise exception 'calling_not_permitted' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.phone_devices
    where id = p_device_id and user_id = auth.uid() and company_id = v_company_id and revoked_at is null
  ) then raise exception 'device_not_paired' using errcode = '55000'; end if;

  select verification_line_e164 into v_line from public.phone_verification_settings where id;
  if v_line is null then raise exception 'verification_line_not_configured' using errcode = '55000'; end if;
  if v_phone is null or v_phone !~ '^\+[0-9]{8,15}$' then raise exception 'invalid_phone_number' using errcode = '22023'; end if;
  if v_phone = v_line then raise exception 'invalid_phone_number' using errcode = '22023'; end if;

  -- Throttle request creation per seller: at most 3 per 10 minutes, 8 per day.
  perform pg_advisory_xact_lock(hashtextextended('phone_verification:' || auth.uid()::text, 0));
  if (select count(*) from public.phone_number_verifications
      where user_id = auth.uid() and created_at > now() - interval '10 minutes') >= 3
    or (select count(*) from public.phone_number_verifications
      where user_id = auth.uid() and created_at > now() - interval '24 hours') >= 8 then
    raise exception 'too_many_requests' using errcode = '54000';
  end if;

  update public.phone_number_verifications
  set status = 'cancelled', ended_at = now(), end_reason = 'replaced', code_hash = null, updated_at = now()
  where user_id = auth.uid() and status in ('awaiting_call', 'callback_in_progress');

  update public.phone_call_commands
  set status = 'cancelled', ended_at = now(), failure_code = 'verification_replaced', updated_at = now()
  where user_id = auth.uid() and kind = 'verification_call'
    and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation');

  loop
    v_attempt := v_attempt + 1;
    v_bytes := gen_random_bytes(4);
    v_reference := 'AAD-'
      || substr(v_alphabet, (get_byte(v_bytes, 0) % 32) + 1, 1)
      || substr(v_alphabet, (get_byte(v_bytes, 1) % 32) + 1, 1)
      || substr(v_alphabet, (get_byte(v_bytes, 2) % 32) + 1, 1)
      || substr(v_alphabet, (get_byte(v_bytes, 3) % 32) + 1, 1);
    begin
      insert into public.phone_number_verifications (
        company_id, user_id, device_id, phone_e164, reference, session_id, request_expires_at
      ) values (
        v_company_id, auth.uid(), p_device_id, v_phone, v_reference,
        nullif(auth.jwt() ->> 'session_id', ''), now() + interval '30 minutes'
      ) returning * into v_row;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then raise; end if;
    end;
  end loop;

  return jsonb_build_object(
    'request', public.phone_verification_payload(v_row),
    'verification_line', v_line
  );
end;
$$;

create or replace function public.cancel_phone_verification_request(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.phone_number_verifications
  set status = 'cancelled', ended_at = now(), end_reason = 'cancelled_by_seller', code_hash = null, updated_at = now()
  where id = p_request_id and user_id = auth.uid() and status in ('awaiting_call', 'callback_in_progress');
  if not found then return false; end if;
  update public.phone_call_commands
  set status = 'cancelled', ended_at = now(), failure_code = 'verification_cancelled', updated_at = now()
  where verification_id = p_request_id and kind = 'verification_call'
    and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation');
  return true;
end;
$$;

-- "Ring til verificering": only ever dials the server-configured line.
create or replace function public.create_verification_call_command(p_request_id uuid, p_idempotency_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_request public.phone_number_verifications%rowtype;
  v_device public.phone_devices%rowtype;
  v_line text;
  v_label text;
  v_command public.phone_call_commands%rowtype;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  perform public.expire_phone_verifications();
  select * into v_request from public.phone_number_verifications
  where id = p_request_id and user_id = auth.uid() and company_id = v_company_id
    and status in ('awaiting_call', 'callback_in_progress') and request_expires_at > now();
  if not found then raise exception 'verification_request_not_open' using errcode = 'P0002'; end if;

  select verification_line_e164, line_label into v_line, v_label from public.phone_verification_settings where id;
  if v_line is null then raise exception 'verification_line_not_configured' using errcode = '55000'; end if;

  select * into v_device from public.phone_devices
  where id = v_request.device_id and user_id = auth.uid() and company_id = v_company_id
    and revoked_at is null and status = 'online' and last_heartbeat_at > now() - interval '75 seconds';
  if not found then raise exception 'phone_offline' using errcode = '55000'; end if;

  select * into v_command from public.phone_call_commands
  where user_id = auth.uid() and verification_id = v_request.id and kind = 'verification_call'
    and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation') and expires_at > now()
  order by created_at desc limit 1;

  if not found then
    insert into public.phone_call_commands (
      company_id, user_id, device_id, lead_id, idempotency_key, phone_number, normalized_phone,
      display_name, requires_confirmation, kind, verification_id, metadata
    ) values (
      v_company_id, auth.uid(), v_device.id, null,
      coalesce(nullif(trim(p_idempotency_key), ''), gen_random_uuid()::text) || ':verification',
      v_line, v_line, coalesce(v_label, 'Flexii') || ' · ' || v_request.reference,
      true, 'verification_call', v_request.id,
      jsonb_build_object('source', 'phone_verification', 'reference', v_request.reference,
        'line_label', coalesce(v_label, 'Flexii'), 'caller_line_masked', public.mask_phone_e164(v_request.phone_e164))
    )
    on conflict (company_id, idempotency_key) do update set updated_at = public.phone_call_commands.updated_at
    returning * into v_command;
  end if;

  return jsonb_build_object(
    'command_id', v_command.id, 'status', v_command.status, 'expires_at', v_command.expires_at,
    'verification_line', v_line, 'reference', v_request.reference
  );
end;
$$;

-- A seller revokes their own binding; a company admin revokes any binding in
-- their company.
create or replace function public.revoke_phone_number_verification(p_verification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_row public.phone_number_verifications%rowtype;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.phone_number_verifications
  set status = 'revoked', ended_at = now(), end_reason = case when user_id = auth.uid() then 'revoked_by_seller' else 'revoked_by_admin' end,
      revoked_by = auth.uid(), code_hash = null, updated_at = now()
  where id = p_verification_id and company_id = v_company_id
    and status in ('verified', 'awaiting_call', 'callback_in_progress')
    and (user_id = auth.uid() or public.is_company_admin(auth.uid()))
  returning * into v_row;
  if not found then return false; end if;

  update public.phone_call_commands
  set status = 'cancelled', ended_at = now(), failure_code = 'verification_revoked', updated_at = now()
  where device_id = v_row.device_id and user_id = v_row.user_id
    and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation');
  return true;
end;
$$;

create or replace function public.list_company_phone_verifications()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_company_id uuid := public.get_user_company_id(auth.uid());
begin
  if auth.uid() is null or v_company_id is null or not public.is_company_admin(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'user_id', v.user_id,
      'seller_name', coalesce(nullif(p.full_name, ''), p.email),
      'device_name', d.display_name,
      'phone_masked', public.mask_phone_e164(v.phone_e164),
      'status', v.status,
      'verified_at', v.verified_at,
      'created_at', v.created_at
    ) order by v.created_at desc)
    from public.phone_number_verifications v
    left join public.profiles p on p.user_id = v.user_id
    left join public.phone_devices d on d.id = v.device_id
    where v.company_id = v_company_id and v.status in ('verified', 'awaiting_call', 'callback_in_progress')
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Platform operator RPCs (cross-tenant, operator only)
-- ---------------------------------------------------------------------------

create or replace function public.list_phone_verification_queue()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_phone_verification_operator(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  perform public.expire_phone_verifications();
  return jsonb_build_object(
    'verification_line', (select verification_line_e164 from public.phone_verification_settings where id),
    'line_label', coalesce((select line_label from public.phone_verification_settings where id), 'Flexii'),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id,
        'reference', v.reference,
        'phone_e164', v.phone_e164,
        'company_name', c.name,
        'seller_name', coalesce(nullif(p.full_name, ''), p.email),
        'status', v.status,
        'created_at', v.created_at,
        'request_expires_at', v.request_expires_at,
        'code_expires_at', v.code_expires_at,
        'codes_issued', v.codes_issued,
        'code_attempts', v.code_attempts
      ) order by v.created_at)
      from public.phone_number_verifications v
      join public.companies c on c.id = v.company_id
      left join public.profiles p on p.user_id = v.user_id
      where v.status in ('awaiting_call', 'callback_in_progress')
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.operator_close_phone_verification(p_request_id uuid, p_reason text default 'operator_closed')
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_phone_verification_operator(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  update public.phone_number_verifications
  set status = 'failed', ended_at = now(),
      end_reason = case when p_reason in ('no_answer', 'wrong_reference', 'number_mismatch', 'operator_closed') then p_reason else 'operator_closed' end,
      code_hash = null, operator_id = auth.uid(), updated_at = now()
  where id = p_request_id and status in ('awaiting_call', 'callback_in_progress');
  return found;
end;
$$;

create or replace function public.set_phone_verification_line(p_phone_number text, p_label text default 'Flexii')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_phone text := public.normalize_phone_number(p_phone_number);
begin
  if not public.is_phone_verification_operator(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_phone is null or v_phone !~ '^\+[0-9]{8,15}$' then raise exception 'invalid_phone_number' using errcode = '22023'; end if;
  insert into public.phone_verification_settings (id, verification_line_e164, line_label, updated_at, updated_by)
  values (true, v_phone, coalesce(nullif(trim(p_label), ''), 'Flexii'), now(), auth.uid())
  on conflict (id) do update set verification_line_e164 = excluded.verification_line_e164,
    line_label = excluded.line_label, updated_at = now(), updated_by = auth.uid();
  return jsonb_build_object('verification_line', v_phone);
end;
$$;

-- ---------------------------------------------------------------------------
-- Service-role RPCs used by the phone-verification edge function
-- ---------------------------------------------------------------------------

create or replace function public.issue_phone_verification_code(
  p_operator_id uuid,
  p_request_id uuid,
  p_code_hash text,
  p_ttl_seconds integer default 600
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_row public.phone_number_verifications%rowtype;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if not public.is_phone_verification_operator(p_operator_id) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid code hash' using errcode = '22023'; end if;
  perform public.expire_phone_verifications();

  select * into v_row from public.phone_number_verifications where id = p_request_id for update;
  if not found or v_row.status not in ('awaiting_call', 'callback_in_progress') then
    raise exception 'verification_request_not_open' using errcode = 'P0002';
  end if;
  if v_row.codes_issued >= 3 then raise exception 'too_many_codes' using errcode = '54000'; end if;

  update public.phone_number_verifications
  set status = 'callback_in_progress', code_hash = p_code_hash,
      code_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_ttl_seconds, 600), 60), 900)),
      code_attempts = 0, codes_issued = codes_issued + 1, operator_id = p_operator_id,
      callback_started_at = coalesce(callback_started_at, now()),
      -- The request must stay open at least as long as the code it carries.
      request_expires_at = greatest(request_expires_at, now() + interval '15 minutes'),
      updated_at = now()
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'request_id', v_row.id, 'reference', v_row.reference, 'phone_e164', v_row.phone_e164,
    'code_expires_at', v_row.code_expires_at, 'codes_issued', v_row.codes_issued
  );
end;
$$;

-- Atomic redemption: the row lock serializes concurrent attempts, so a code
-- can succeed at most once and every wrong guess is counted.
create or replace function public.redeem_phone_verification_code(
  p_user_id uuid,
  p_request_id uuid,
  p_code_hash text,
  p_session_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.phone_number_verifications%rowtype;
  v_line text;
  v_attempts integer;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;

  select * into v_row from public.phone_number_verifications
  where id = p_request_id and user_id = p_user_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.status not in ('awaiting_call', 'callback_in_progress') then
    return jsonb_build_object('result', 'not_open', 'status', v_row.status);
  end if;
  if v_row.session_id is not null and v_row.session_id is distinct from nullif(p_session_id, '') then
    return jsonb_build_object('result', 'wrong_session');
  end if;
  if public.get_user_company_id(p_user_id) is distinct from v_row.company_id
    or not public.can_place_sales_calls(p_user_id)
    or not exists (select 1 from public.phone_devices d where d.id = v_row.device_id and d.user_id = p_user_id and d.revoked_at is null) then
    update public.phone_number_verifications
    set status = 'failed', ended_at = now(), end_reason = 'access_changed', code_hash = null, updated_at = now()
    where id = v_row.id;
    return jsonb_build_object('result', 'not_open', 'status', 'failed');
  end if;
  if v_row.code_hash is null then return jsonb_build_object('result', 'no_code'); end if;
  if v_row.code_expires_at <= now() then
    update public.phone_number_verifications set code_hash = null, updated_at = now() where id = v_row.id;
    return jsonb_build_object('result', 'expired');
  end if;

  v_attempts := v_row.code_attempts + 1;
  if p_code_hash is not null and p_code_hash = v_row.code_hash then
    select verification_line_e164 into v_line from public.phone_verification_settings where id;
    -- A device has at most one verified number; a newer verification
    -- supersedes the older binding for the same device.
    update public.phone_number_verifications
    set status = 'revoked', ended_at = now(), end_reason = 'superseded', updated_at = now()
    where device_id = v_row.device_id and status = 'verified' and id <> v_row.id;
    update public.phone_number_verifications
    set status = 'verified', verified_at = now(), verified_via_line = v_line, code_hash = null,
        code_attempts = v_attempts, ended_at = null, end_reason = null, updated_at = now()
    where id = v_row.id
    returning * into v_row;
    update public.phone_call_commands
    set status = 'cancelled', ended_at = now(), failure_code = 'verification_completed', updated_at = now()
    where verification_id = v_row.id and kind = 'verification_call'
      and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation');
    return jsonb_build_object('result', 'verified', 'verification', public.phone_verification_payload(v_row));
  end if;

  if v_attempts >= 5 then
    update public.phone_number_verifications
    set code_attempts = v_attempts, status = 'failed', ended_at = now(), end_reason = 'too_many_attempts',
        code_hash = null, updated_at = now()
    where id = v_row.id;
    return jsonb_build_object('result', 'locked');
  end if;
  update public.phone_number_verifications set code_attempts = v_attempts, updated_at = now() where id = v_row.id;
  return jsonb_build_object('result', 'invalid', 'attempts_left', 5 - v_attempts);
end;
$$;

-- Used by the device relay before it hands a command to the phone and again
-- right before the phone opens its dialer.
create or replace function public.phone_command_is_authorized(p_command_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_command public.phone_call_commands%rowtype;
  v_line text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_command from public.phone_call_commands where id = p_command_id;
  if not found or v_command.expires_at <= now()
    or v_command.status not in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation') then
    return false;
  end if;
  if public.get_user_company_id(v_command.user_id) is distinct from v_command.company_id
    or not public.can_place_sales_calls(v_command.user_id)
    or not exists (select 1 from public.phone_devices d where d.id = v_command.device_id
                   and d.user_id = v_command.user_id and d.revoked_at is null) then
    return false;
  end if;
  if v_command.kind = 'verification_call' then
    select verification_line_e164 into v_line from public.phone_verification_settings where id;
    return v_line is not null and v_command.normalized_phone = v_line and exists (
      select 1 from public.phone_number_verifications v
      where v.id = v_command.verification_id and v.user_id = v_command.user_id
        and v.status in ('awaiting_call', 'callback_in_progress') and v.request_expires_at > now()
    );
  end if;
  return exists (
    select 1 from public.phone_number_verifications v
    where v.id = v_command.verification_id and v.device_id = v_command.device_id
      and v.user_id = v_command.user_id and v.status = 'verified'
  ) and exists (
    select 1 from public.customers c
    where c.id = v_command.lead_id and c.company_id = v_command.company_id
      and public.normalize_phone_number(c.phone) = v_command.normalized_phone
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Sales call commands (replaces the client-trusted version)
-- ---------------------------------------------------------------------------

create or replace function public.create_phone_call_command(
  p_device_id uuid,
  p_phone_number text,
  p_lead_id uuid default null,
  p_display_name text default null,
  p_idempotency_key text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_device public.phone_devices%rowtype;
  v_verification public.phone_number_verifications%rowtype;
  v_lead public.customers%rowtype;
  v_command public.phone_call_commands%rowtype;
  v_phone text;
  v_key text := coalesce(nullif(trim(p_idempotency_key), ''), gen_random_uuid()::text);
  v_reused boolean := false;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not public.can_place_sales_calls(auth.uid()) then raise exception 'calling_not_permitted' using errcode = '42501'; end if;
  if p_lead_id is null then raise exception 'lead_required' using errcode = '22023'; end if;

  -- The number always comes from the CRM row the caller may access; the
  -- client-supplied p_phone_number is ignored.
  select * into v_lead from public.customers where id = p_lead_id and company_id = v_company_id;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  v_phone := public.normalize_phone_number(v_lead.phone);
  if v_phone is null then raise exception 'lead_has_no_valid_phone' using errcode = '22023'; end if;

  select * into v_device from public.phone_devices
  where id = p_device_id and company_id = v_company_id and user_id = auth.uid() and revoked_at is null;
  if not found then raise exception 'device_not_paired' using errcode = '55000'; end if;

  select * into v_verification from public.phone_number_verifications
  where device_id = v_device.id and user_id = auth.uid() and company_id = v_company_id and status = 'verified';
  if not found then raise exception 'phone_verification_required' using errcode = '42501'; end if;

  if v_device.status <> 'online' or v_device.last_heartbeat_at is null
    or v_device.last_heartbeat_at <= now() - interval '75 seconds' then
    raise exception 'phone_offline' using errcode = '55000';
  end if;

  -- Double click / retry: reuse a still-active command for the same lead.
  perform pg_advisory_xact_lock(hashtextextended('phone_call:' || auth.uid()::text || ':' || p_lead_id::text, 0));
  select * into v_command from public.phone_call_commands
  where user_id = auth.uid() and lead_id = p_lead_id and device_id = v_device.id and kind = 'lead_call'
    and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation') and expires_at > now()
  order by created_at desc limit 1;
  if found then
    v_reused := true;
  else
    insert into public.phone_call_commands (
      company_id, user_id, device_id, lead_id, idempotency_key, phone_number,
      normalized_phone, display_name, requires_confirmation, kind, verification_id, metadata
    ) values (
      v_company_id, auth.uid(), v_device.id, v_lead.id, v_key, v_lead.phone, v_phone,
      coalesce(nullif(trim(p_display_name), ''), v_lead.name),
      v_device.platform = 'ios' or coalesce((v_device.capabilities->>'direct_carrier_call')::boolean, false) = false,
      'lead_call', v_verification.id,
      coalesce(p_metadata, '{}'::jsonb)
        || jsonb_build_object('caller_line_masked', public.mask_phone_e164(v_verification.phone_e164))
    )
    on conflict (company_id, idempotency_key) do update
      set updated_at = public.phone_call_commands.updated_at
    returning * into v_command;
    if v_command.user_id <> auth.uid() then raise exception 'Not authorized' using errcode = '42501'; end if;
  end if;

  return jsonb_build_object(
    'command_id', v_command.id, 'status', v_command.status,
    'requires_confirmation', v_command.requires_confirmation,
    'expires_at', v_command.expires_at, 'reused', v_reused,
    'verified_line_masked', public.mask_phone_e164(v_verification.phone_e164)
  );
end;
$$;

-- Mobile CRM ("ring fra denne telefon"): same server rules, and the number to
-- dial comes from the CRM row. The phone in hand cannot be proven to be the
-- verified device from a web page; the UI tells the seller which line to use.
create or replace function public.authorize_direct_lead_call(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_verification public.phone_number_verifications%rowtype;
  v_lead public.customers%rowtype;
  v_phone text;
  v_command_id uuid;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not public.can_place_sales_calls(auth.uid()) then raise exception 'calling_not_permitted' using errcode = '42501'; end if;
  select * into v_lead from public.customers where id = p_lead_id and company_id = v_company_id;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  v_phone := public.normalize_phone_number(v_lead.phone);
  if v_phone is null then raise exception 'lead_has_no_valid_phone' using errcode = '22023'; end if;

  select v.* into v_verification from public.phone_number_verifications v
  join public.phone_devices d on d.id = v.device_id and d.revoked_at is null
  where v.user_id = auth.uid() and v.company_id = v_company_id and v.status = 'verified'
  order by v.verified_at desc limit 1;
  if not found then raise exception 'phone_verification_required' using errcode = '42501'; end if;

  insert into public.phone_call_commands (
    company_id, user_id, device_id, lead_id, idempotency_key, phone_number, normalized_phone,
    display_name, requires_confirmation, kind, verification_id, status, delivered_at, dialer_opened_at, metadata
  ) values (
    v_company_id, auth.uid(), v_verification.device_id, v_lead.id, gen_random_uuid()::text, v_lead.phone, v_phone,
    v_lead.name, true, 'lead_call', v_verification.id, 'dialer_opened', now(), now(),
    jsonb_build_object('source', 'on_device')
  ) returning id into v_command_id;

  return jsonb_build_object(
    'command_id', v_command_id, 'phone', v_phone,
    'verified_line_masked', public.mask_phone_e164(v_verification.phone_e164)
  );
end;
$$;

create or replace function public.get_my_calling_line()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_result jsonb;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  select jsonb_build_object(
    'device_id', d.id,
    'device_name', d.display_name,
    'device_online', d.status = 'online' and d.last_heartbeat_at > now() - interval '75 seconds',
    'phone_masked', public.mask_phone_e164(v.phone_e164),
    'verified_at', v.verified_at
  ) into v_result
  from public.phone_number_verifications v
  join public.phone_devices d on d.id = v.device_id and d.revoked_at is null
  where v.user_id = auth.uid() and v.company_id = v_company_id and v.status = 'verified'
  order by (d.status = 'online' and d.last_heartbeat_at > now() - interval '75 seconds') desc, v.verified_at desc
  limit 1;
  return jsonb_build_object('can_place_calls', public.can_place_sales_calls(auth.uid()), 'line', v_result);
end;
$$;

-- Revoking a device ends its verification and any command not yet executed.
create or replace function public.phone_device_revoked_cleanup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.revoked_at is not null and old.revoked_at is null then
    update public.phone_number_verifications
    set status = case when status = 'verified' then 'revoked' else 'cancelled' end,
        ended_at = now(), end_reason = 'device_revoked', code_hash = null, updated_at = now()
    where device_id = new.id and status in ('verified', 'awaiting_call', 'callback_in_progress');
    update public.phone_call_commands
    set status = 'cancelled', ended_at = now(), failure_code = 'device_revoked', updated_at = now()
    where device_id = new.id and status in ('queued', 'delivered', 'acknowledged', 'awaiting_confirmation');
  end if;
  return new;
end;
$$;

drop trigger if exists phone_device_revoked_cleanup on public.phone_devices;
create trigger phone_device_revoked_cleanup
  after update of revoked_at on public.phone_devices
  for each row execute function public.phone_device_revoked_cleanup();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.mask_phone_e164(text) from public, anon;
grant execute on function public.mask_phone_e164(text) to authenticated, service_role;

revoke all on function public.get_phone_verification_status(uuid) from public, anon;
grant execute on function public.get_phone_verification_status(uuid) to authenticated;
revoke all on function public.create_phone_verification_request(uuid, text) from public, anon;
grant execute on function public.create_phone_verification_request(uuid, text) to authenticated;
revoke all on function public.cancel_phone_verification_request(uuid) from public, anon;
grant execute on function public.cancel_phone_verification_request(uuid) to authenticated;
revoke all on function public.create_verification_call_command(uuid, text) from public, anon;
grant execute on function public.create_verification_call_command(uuid, text) to authenticated;
revoke all on function public.revoke_phone_number_verification(uuid) from public, anon;
grant execute on function public.revoke_phone_number_verification(uuid) to authenticated;
revoke all on function public.list_company_phone_verifications() from public, anon;
grant execute on function public.list_company_phone_verifications() to authenticated;
revoke all on function public.list_phone_verification_queue() from public, anon;
grant execute on function public.list_phone_verification_queue() to authenticated;
revoke all on function public.operator_close_phone_verification(uuid, text) from public, anon;
grant execute on function public.operator_close_phone_verification(uuid, text) to authenticated;
revoke all on function public.set_phone_verification_line(text, text) from public, anon;
grant execute on function public.set_phone_verification_line(text, text) to authenticated;
revoke all on function public.create_phone_call_command(uuid, text, uuid, text, text, jsonb) from public, anon;
grant execute on function public.create_phone_call_command(uuid, text, uuid, text, text, jsonb) to authenticated;
revoke all on function public.authorize_direct_lead_call(uuid) from public, anon;
grant execute on function public.authorize_direct_lead_call(uuid) to authenticated;
revoke all on function public.get_my_calling_line() from public, anon;
grant execute on function public.get_my_calling_line() to authenticated;

revoke all on function public.issue_phone_verification_code(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.issue_phone_verification_code(uuid, uuid, text, integer) to service_role;
revoke all on function public.redeem_phone_verification_code(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.redeem_phone_verification_code(uuid, uuid, text, text) to service_role;
revoke all on function public.phone_command_is_authorized(uuid) from public, anon, authenticated;
grant execute on function public.phone_command_is_authorized(uuid) to service_role;
revoke all on function public.phone_device_revoked_cleanup() from public, anon, authenticated;
