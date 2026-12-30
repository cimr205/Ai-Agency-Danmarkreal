-- Creating a lead by hand was "look up the address, then insert" from the
-- browser, so simultaneous requests all passed the lookup. The lookup and the
-- insert now share one transaction behind a lock on company + address.
-- A unique index is deliberately not used: importers write leads too, and
-- existing data may already hold repeats.
-- Rollback: drop function public.create_manual_lead(jsonb); drop index customers_company_email_lookup.

create index if not exists customers_company_email_lookup
  on public.customers (company_id, normalized_email) where normalized_email is not null;

create or replace function public.create_manual_lead(p_input jsonb)
returns public.customers
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_company uuid := public.get_user_company_id(v_user);
  v_email text := lower(btrim(p_input->>'email'));
  v_row public.customers;
begin
  if v_user is null or v_company is null then
    raise exception 'No company' using errcode = '42501';
  end if;
  if nullif(v_email, '') is null then
    raise exception 'Email required' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('manual_lead:' || v_company::text || ':' || v_email, 0));

  if exists (select 1 from public.customers where company_id = v_company and normalized_email = v_email) then
    raise exception 'DUPLICATE_LEAD_EMAIL' using errcode = 'P0001';
  end if;

  insert into public.customers
    (company_id, created_by, owner_id, record_type, status, name, email, phone, company_name, notes, address, vat_number)
  values
    (v_company, v_user, v_user, 'lead', 'new', btrim(p_input->>'name'), v_email,
     p_input->>'phone', p_input->>'company_name', p_input->>'notes', p_input->>'address', p_input->>'vat_number')
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.create_manual_lead(jsonb) from public, anon;
grant execute on function public.create_manual_lead(jsonb) to authenticated;
