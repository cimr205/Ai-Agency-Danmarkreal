-- Stripe Connect routing: customer payments go to the tenant's own connected
-- account. One connected account belongs to exactly one company, it is
-- created by the platform with the company id in its metadata, and it only
-- becomes active when Stripe's signed account.updated event confirms it for
-- that same company. Payments are matched to the active account in the
-- webhook (supabase/functions/_shared/stripeConnect.ts).

alter table public.payment_merchant_accounts
  add column if not exists details_submitted boolean not null default false,
  add column if not exists verified_at timestamptz,
  add column if not exists last_event_id text;

create unique index if not exists payment_merchant_accounts_account_unique
  on public.payment_merchant_accounts(stripe_account_id);

-- Called by the onboarding edge function after it created the account at Stripe.
create or replace function public.register_merchant_account(_company_id uuid, _stripe_account_id text, _actor uuid)
returns public.payment_merchant_accounts
language plpgsql security definer set search_path = public as $$
declare v_row public.payment_merchant_accounts;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.user_roles r where r.user_id = _actor and r.company_id = _company_id and r.role in ('owner', 'company_admin')) then
    raise exception 'Only an owner or admin can connect payments' using errcode = '42501';
  end if;
  select * into v_row from public.payment_merchant_accounts where company_id = _company_id for update;
  if found and v_row.status <> 'disconnected' and v_row.stripe_account_id <> _stripe_account_id then
    raise exception 'The company already has a connected account' using errcode = '23505';
  end if;
  insert into public.payment_merchant_accounts(company_id, stripe_account_id, status, charges_enabled, connected_by, connected_at, updated_at)
  values (_company_id, _stripe_account_id, 'pending', false, _actor, now(), now())
  on conflict (company_id) do update set stripe_account_id = excluded.stripe_account_id, status = 'pending', charges_enabled = false,
    details_submitted = false, verified_at = null, connected_by = excluded.connected_by, connected_at = now(), updated_at = now()
  returning * into v_row;
  perform public.emit_workspace_event(_company_id, 'payments.merchant_connecting', 'stripe-connect', 'payment_merchant_account', _company_id::text,
    jsonb_build_object('account', _stripe_account_id), _actor, 'merchant-connect:' || _stripe_account_id);
  return v_row;
end; $$;
revoke all on function public.register_merchant_account(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.register_merchant_account(uuid, text, uuid) to service_role;

-- Stripe's signed account.updated: activates only the company the account was created for.
create or replace function public.apply_merchant_account_update(
  _stripe_account_id text, _company_id uuid, _charges_enabled boolean, _details_submitted boolean, _event_id text
) returns public.payment_merchant_accounts
language plpgsql security definer set search_path = public as $$
declare v_row public.payment_merchant_accounts;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_row from public.payment_merchant_accounts where stripe_account_id = _stripe_account_id for update;
  if not found then raise exception 'Unknown connected account' using errcode = 'P0002'; end if;
  if v_row.company_id <> _company_id then
    raise exception 'Connected account belongs to another company' using errcode = '42501';
  end if;
  if v_row.status = 'disconnected' then return v_row; end if;
  update public.payment_merchant_accounts set
    charges_enabled = _charges_enabled, details_submitted = _details_submitted,
    status = case when _charges_enabled and _details_submitted then 'active' when _details_submitted then 'restricted' else 'pending' end,
    verified_at = case when _charges_enabled and _details_submitted then coalesce(verified_at, now()) else verified_at end,
    last_event_id = _event_id, updated_at = now()
   where company_id = v_row.company_id returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.apply_merchant_account_update(text, uuid, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.apply_merchant_account_update(text, uuid, boolean, boolean, text) to service_role;

-- The owner can stop taking payments through the connected account at once.
create or replace function public.disconnect_merchant_account()
returns public.payment_merchant_accounts
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_row public.payment_merchant_accounts;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can disconnect payments' using errcode = '42501';
  end if;
  update public.payment_merchant_accounts set status = 'disconnected', charges_enabled = false, updated_at = now()
   where company_id = v_company returning * into v_row;
  if not found then raise exception 'No connected account' using errcode = 'P0002'; end if;
  return v_row;
end; $$;
revoke all on function public.disconnect_merchant_account() from public, anon;
grant execute on function public.disconnect_merchant_account() to authenticated;
