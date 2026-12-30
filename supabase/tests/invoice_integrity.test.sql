-- Issued invoices and completed payments are records (20261230010000).
begin;
select plan(1);

do $$
declare
  v_company uuid;
  v_admin uuid;
  v_member uuid;
  v_customer uuid;
  v_draft uuid;
  v_sent uuid;
  v_payment uuid;
  v_offer uuid;
  v_quote uuid;
  v_from_quote uuid;
  v_sql text;
  v_state text;
begin
  insert into public.companies (id, name) values (gen_random_uuid(), 'Integrity Co') returning id into v_company;
  insert into auth.users (id, email) values (gen_random_uuid(), 'ii-admin-'||gen_random_uuid()||'@test.local') returning id into v_admin;
  insert into auth.users (id, email) values (gen_random_uuid(), 'ii-member-'||gen_random_uuid()||'@test.local') returning id into v_member;
  update public.profiles set company_id = v_company where user_id in (v_admin, v_member);
  insert into public.user_roles (user_id, company_id, role) values (v_admin, v_company, 'company_admin');
  insert into public.customers (id, company_id, name, email, record_type, status, created_by)
    values (gen_random_uuid(), v_company, 'C', 'ii-customer@test.local', 'customer', 'customer', v_admin) returning id into v_customer;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_member::text, true);

  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, created_by)
    values (v_company, v_customer, '', 100, 'draft', v_member) returning id into v_draft;
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, created_by)
    values (v_company, v_customer, '', 1000, 'sent', v_member) returning id into v_sent;

  -- A draft is still editable.
  update public.invoices set amount = 150 where id = v_draft;

  -- A member cannot invent a paid invoice, rewrite an issued one or cancel it.
  foreach v_sql in array array[
    format($q$insert into public.invoices (company_id, customer_id, invoice_number, amount, status, created_by)
      values (%L, %L, '', 5, 'paid', %L)$q$, v_company, v_customer, v_member),
    format('update public.invoices set status = %L where id = %L', 'cancelled', v_sent)
  ] loop
    v_state := null;
    begin execute v_sql; exception when others then v_state := sqlstate; end;
    if v_state is distinct from '42501' then raise exception 'member was not stopped (%): %', v_state, v_sql; end if;
  end loop;

  -- Nobody rewrites or deletes an issued invoice, an admin included.
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  foreach v_sql in array array[
    format('update public.invoices set amount = 1 where id = %L', v_sent),
    format('update public.invoices set invoice_number = %L where id = %L', 'X-1', v_sent),
    format('update public.invoices set currency = %L where id = %L', 'EUR', v_sent),
    format('update public.invoices set lines = %L::jsonb where id = %L', '[{"description":"x"}]', v_sent),
    format('update public.invoices set status = %L where id = %L', 'draft', v_sent),
    format('delete from public.invoices where id = %L', v_sent)
  ] loop
    v_state := null;
    begin execute v_sql; exception when others then v_state := sqlstate; end;
    if v_state is distinct from '55000' then raise exception 'issued invoice changed (%): %', v_state, v_sql; end if;
  end loop;
  -- The due date and notes remain editable.
  update public.invoices set due_date = current_date + 30, notes = 'extended' where id = v_sent;

  -- A completed payment cannot be rewritten or deleted; it can be reversed.
  v_payment := (public.register_invoice_payment(v_sent, 1000, 'manual', now(), 'ii-1', null, '{}') ->> 'payment_id')::uuid;
  if (select status::text from public.invoices where id = v_sent) <> 'paid' then raise exception 'not paid'; end if;
  foreach v_sql in array array[
    format('update public.payments set amount = 1 where id = %L', v_payment),
    format('delete from public.payments where id = %L', v_payment),
    format('update public.invoices set status = %L where id = %L', 'sent', v_sent)
  ] loop
    v_state := null;
    begin execute v_sql; exception when others then v_state := sqlstate; end;
    if v_state is distinct from '55000' then raise exception 'payment record changed (%): %', v_state, v_sql; end if;
  end loop;
  update public.payments set reversed_at = now(), reversal_reason = 'test' where id = v_payment;
  if (select status::text from public.invoices where id = v_sent) <> 'sent' then raise exception 'reversal did not reopen'; end if;

  -- A draft can be deleted.
  if not public.delete_draft_invoice(v_draft) then raise exception 'draft not deleted'; end if;

  -- Members cannot write payment rows past the RPC.
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'payments' and cmd = 'INSERT') then
    raise exception 'direct payment inserts are still allowed';
  end if;

  -- The quote's currency reaches the invoice.
  insert into public.tenant_offers (company_id, name, unit_price, currency, created_by)
    values (v_company, 'Euro offer', 10, 'EUR', v_admin) returning id into v_offer;
  insert into public.quotes (company_id, created_by, title, status, customer_id, lines, total)
    values (v_company, v_admin, 'Q', 'accepted', v_customer, jsonb_build_array(jsonb_build_object('offer_id', v_offer)), 10)
    returning id into v_quote;
  if (select currency from public.quotes where id = v_quote) <> 'EUR' then raise exception 'quote currency lost'; end if;
  v_from_quote := (public.quote_to_invoice(v_quote, null, null) ->> 'invoice_id')::uuid;
  if (select currency from public.invoices where id = v_from_quote) <> 'EUR' then raise exception 'invoice currency lost'; end if;
  if (select invoice_number from public.invoices where id = v_from_quote) !~ '^\d{4}-\d{4,}$' then
    raise exception 'invoice is outside the number series';
  end if;

  -- Deleting the whole company still works.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);
  delete from public.companies where id = v_company;
  if exists (select 1 from public.invoices where company_id = v_company)
     or exists (select 1 from public.payments where company_id = v_company) then
    raise exception 'company deletion left records behind';
  end if;
end $$;

select pass('issued invoices and completed payments are protected; drafts and company deletion still work');
select * from finish();
rollback;
