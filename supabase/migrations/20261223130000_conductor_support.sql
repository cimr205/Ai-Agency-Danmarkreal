-- Conductor support: where a tenant gets paid, and an honest queue view for
-- the worker's /health.

-- The tenant's own payment account (Stripe Connect). Payments from the
-- tenant's customers go to the tenant, never to the platform's billing
-- account. Connected through an owner-run onboarding flow; no secret here.
create table if not exists public.payment_merchant_accounts (
  company_id uuid primary key references public.companies(id) on delete cascade,
  provider text not null default 'stripe' check (provider in ('stripe')),
  stripe_account_id text not null check (stripe_account_id ~ '^acct_[A-Za-z0-9]+$'),
  status text not null default 'pending' check (status in ('pending', 'active', 'restricted', 'disconnected')),
  charges_enabled boolean not null default false,
  connected_by uuid,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.payment_merchant_accounts enable row level security;
drop policy if exists "members read merchant account" on public.payment_merchant_accounts;
create policy "members read merchant account" on public.payment_merchant_accounts
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.payment_merchant_accounts from anon, authenticated;

-- Queue state for monitoring: due, leased, blocked and dead-lettered work,
-- plus how late the oldest due journey is.
create or replace function public.journey_queue_health()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'due', count(*) filter (where j.next_action is not null and j.next_action_at <= now() and j.blocked_reason is null
                              and (j.lease_until is null or j.lease_until < now())),
    'leased', count(*) filter (where j.lease_until >= now()),
    'blocked', count(*) filter (where j.blocked_reason is not null),
    'dead_letter', count(*) filter (where j.blocked_reason = 'dead_letter'),
    'oldest_due_seconds', coalesce(extract(epoch from now() - min(j.next_action_at) filter (
        where j.next_action is not null and j.next_action_at <= now() and j.blocked_reason is null)), 0)::integer,
    'open_requests', (select count(*) from public.control_room_requests r where r.status = 'open'),
    'runs_last_hour', (select count(*) from public.sales_journey_runs r where r.claimed_at > now() - interval '1 hour'),
    'failed_last_hour', (select count(*) from public.sales_journey_runs r where r.claimed_at > now() - interval '1 hour' and r.outcome in ('retry', 'blocked'))
  ) from public.sales_journeys j;
$$;
revoke all on function public.journey_queue_health() from public, anon, authenticated;
grant execute on function public.journey_queue_health() to service_role;
