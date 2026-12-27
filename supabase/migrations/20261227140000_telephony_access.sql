-- Buying a number costs the platform money every month. The limit is taken
-- before the purchase, under a per-company lock, so parallel requests and
-- buy/release loops cannot pass it.
--
-- Rollback: drop functions reserve_phone_purchase(uuid,uuid) and
-- reserve_platform_call(uuid); drop tables phone_purchases and platform_calls;
-- grant delete on phone_provisions to authenticated.

create table if not exists public.phone_purchases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed')),
  phone_number text,
  twilio_sid text,
  created_at timestamptz not null default now()
);
create index if not exists phone_purchases_company_idx on public.phone_purchases(company_id, created_at desc);
alter table public.phone_purchases enable row level security;
revoke all on public.phone_purchases from anon, authenticated;
grant all on public.phone_purchases to service_role;

-- Deleting the record does not stop Twilio billing: release goes through the
-- phone-release function only.
revoke delete on public.phone_provisions from anon, authenticated;

create or replace function public.reserve_phone_purchase(_company_id uuid, _user_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_active integer; v_pending integer; v_recent integer; v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('phone_purchase:' || _company_id::text, 0));
  select count(*) into v_active from public.phone_provisions where company_id = _company_id;
  -- A purchase with no recorded answer may exist at Twilio: count it for a day.
  select count(*) into v_pending from public.phone_purchases
   where company_id = _company_id and status = 'pending' and created_at > now() - interval '24 hours';
  if v_active + v_pending >= 3 then raise exception 'phone_number_limit' using errcode = '54000'; end if;
  select count(*) into v_recent from public.phone_purchases
   where company_id = _company_id and status <> 'failed' and created_at > now() - interval '30 days';
  if v_recent >= 6 then raise exception 'phone_purchase_limit' using errcode = '54000'; end if;
  insert into public.phone_purchases(company_id, requested_by) values (_company_id, _user_id) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.reserve_phone_purchase(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reserve_phone_purchase(uuid,uuid) to service_role;

-- Calls paid by the platform account: 100 per company in any 24 hours. The
-- place is taken under a lock before dialling; a definite refusal gives it back.
create table if not exists public.platform_calls (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  status text not null default 'reserved' check (status in ('reserved', 'failed')),
  created_at timestamptz not null default now()
);
create index if not exists platform_calls_company_idx on public.platform_calls(company_id, created_at desc);
alter table public.platform_calls enable row level security;
revoke all on public.platform_calls from anon, authenticated;
grant all on public.platform_calls to service_role;

create or replace function public.reserve_platform_call(_company_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_count integer; v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('platform_call:' || _company_id::text, 0));
  select count(*) into v_count from public.platform_calls
   where company_id = _company_id and status <> 'failed' and created_at > now() - interval '24 hours';
  if v_count >= 100 then raise exception 'platform_call_limit' using errcode = '54000'; end if;
  insert into public.platform_calls(company_id) values (_company_id) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.reserve_platform_call(uuid) from public, anon, authenticated;
grant execute on function public.reserve_platform_call(uuid) to service_role;
