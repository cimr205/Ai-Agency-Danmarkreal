-- get_company_for_user: a caller with no company (including anon) must be refused.
-- `<>` yields NULL for such callers, so the old guard let them through.
create or replace function public.get_company_for_user(_company_id uuid)
 returns table(id uuid, name text, cvr text, address text, phone text, email text, website text, logo_url text, industry text, company_size text, status text, mode text, onboarding_completed boolean, onboarding_step integer, compliance_checklist jsonb, created_at timestamp with time zone, updated_at timestamp with time zone, trial_ends_at timestamp with time zone, seat_limit_trial integer, purchased_seats integer, subscription_status text, bank_name text, bank_reg_number text, bank_account_number text, iban text, swift text, payment_reference_note text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  if auth.role() <> 'service_role' and get_user_company_id(auth.uid()) is distinct from _company_id then
    raise exception 'Not authorized';
  end if;
  return query select c.id, c.name, c.cvr, c.address, c.phone, c.email, c.website,
    c.logo_url, c.industry, c.company_size, c.status, c.mode,
    c.onboarding_completed, c.onboarding_step, c.compliance_checklist,
    c.created_at, c.updated_at, c.trial_ends_at, c.seat_limit_trial, c.purchased_seats, c.subscription_status,
    c.bank_name, c.bank_reg_number, c.bank_account_number, c.iban, c.swift, c.payment_reference_note
  from public.companies c where c.id = _company_id;
end;
$function$;

revoke all on function public.get_company_for_user(uuid) from public, anon;
grant execute on function public.get_company_for_user(uuid) to authenticated, service_role;
revoke all on function public.increment_usage_quota(uuid, text, integer) from public, anon;
grant execute on function public.increment_usage_quota(uuid, text, integer) to authenticated, service_role;
