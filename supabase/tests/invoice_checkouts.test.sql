-- One payable Stripe link per invoice (20261228120000_invoice_checkouts).
begin;
select plan(1);

do $$
declare
  v_company uuid;
  v_admin uuid;
  v_customer uuid;
  v_inv uuid;
  r jsonb;
  s jsonb;
  v_payment uuid;
begin
  insert into public.companies (id, name) values (gen_random_uuid(), 'Checkout Test Co') returning id into v_company;
  insert into auth.users (id, email) values (gen_random_uuid(), 'co-admin-'||gen_random_uuid()||'@test.local') returning id into v_admin;
  update public.profiles set company_id = v_company where user_id = v_admin;
  insert into public.user_roles (user_id, company_id, role) values (v_admin, v_company, 'company_admin');
  insert into public.customers (id, company_id, name, email, record_type, status, created_by)
    values (gen_random_uuid(), v_company, 'C', 'co-customer@test.local', 'customer', 'customer', v_admin) returning id into v_customer;
  insert into public.invoices (id, company_id, customer_id, invoice_number, amount, status, created_by)
    values (gen_random_uuid(), v_company, v_customer, 'CO-1', 1000, 'sent', v_admin) returning id into v_inv;

  r := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  if r->>'status' <> 'create' or (r->>'amount')::numeric <> 1000 then raise exception 'first reserve: %', r; end if;
  if public.reserve_invoice_checkout(v_company, v_inv, 'engine', 'acct_A')->>'status' <> 'busy' then raise exception 'second creator was not stopped'; end if;
  if not public.attach_invoice_checkout((r->>'id')::uuid, 'cs_1', 'https://x/1') then raise exception 'attach refused'; end if;
  s := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  if s->>'status' <> 'reuse' or s->>'url' <> 'https://x/1' then raise exception 'same link not reused: %', s; end if;
  if public.reserve_invoice_checkout(gen_random_uuid(), v_inv, 'app', 'acct_A')->>'status' <> 'unpayable' then
    raise exception 'another company reached the invoice';
  end if;

  -- The other origin must close the first link, and cannot proceed until it has.
  s := public.reserve_invoice_checkout(v_company, v_inv, 'engine', 'acct_A');
  if s->>'status' <> 'close' or s->>'session_id' <> 'cs_1' then raise exception 'expected close: %', s; end if;
  if (select count(*) from public.claim_checkout_closures(10, v_inv)) <> 1 then raise exception 'closure not claimable'; end if;
  if (select count(*) from public.claim_checkout_closures(10, v_inv)) <> 0 then raise exception 'closure claimed twice'; end if;
  perform public.finish_checkout_closure((r->>'id')::uuid, false, 'stripe down');
  if public.reserve_invoice_checkout(v_company, v_inv, 'engine', 'acct_A')->>'status' <> 'close' then
    raise exception 'a failed closure stopped blocking';
  end if;
  perform public.finish_checkout_closure((r->>'id')::uuid, true);

  -- Time alone releases nothing: an expired link is still Stripe's to confirm.
  r := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  perform public.attach_invoice_checkout((r->>'id')::uuid, 'cs_old', 'https://x/old');
  update public.invoice_checkouts set expires_at = now() - interval '1 minute' where id = (r->>'id')::uuid;
  if public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A')->>'status' <> 'close' then
    raise exception 'an expired link was dropped without asking Stripe';
  end if;
  -- The booked (or failed) outcome releases it.
  perform public.settle_invoice_checkout('cs_old');
  if (select state from public.invoice_checkouts where id = (r->>'id')::uuid) <> 'closed' then raise exception 'settle did not release'; end if;

  -- A slow creator whose reservation was taken over must not collide with the new one.
  r := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  update public.invoice_checkouts set created_at = now() - interval '3 minutes' where id = (r->>'id')::uuid;
  s := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  if public.attach_invoice_checkout((r->>'id')::uuid, 'cs_late', 'https://x/late') then raise exception 'late attach accepted'; end if;
  if not public.attach_invoice_checkout((s->>'id')::uuid, 'cs_new', 'https://x/new') then raise exception 'takeover refused'; end if;
  perform public.settle_invoice_checkout('cs_new');

  -- A part payment by any path queues the open link for closing.
  r := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  perform public.attach_invoice_checkout((r->>'id')::uuid, 'cs_2', 'https://x/2');
  insert into public.payments (company_id, invoice_id, amount, status, payment_method, created_by, idempotency_key)
    values (v_company, v_inv, 400, 'completed', 'manual', v_admin, 'co-400') returning id into v_payment;
  if (select state from public.invoice_checkouts where id = (r->>'id')::uuid) <> 'closing' then raise exception 'part payment left the link open'; end if;
  perform public.finish_checkout_closure((r->>'id')::uuid, true);

  -- A payment while Stripe is being asked: the link is never handed out.
  r := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  if (r->>'amount')::numeric <> 600 then raise exception 'rest amount: %', r; end if;
  update public.invoices set status = 'cancelled' where id = v_inv;
  if public.attach_invoice_checkout((r->>'id')::uuid, 'cs_3', 'https://x/3') then raise exception 'attached to a cancelled invoice'; end if;
  -- Its URL was never handed out, so it does not block anything; the caller expires it at once.
  if (select state from public.invoice_checkouts where id = (r->>'id')::uuid) <> 'closed' then raise exception 'unpublished reservation left blocking'; end if;
  if public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A')->>'status' <> 'unpayable' then raise exception 'cancelled invoice got a link'; end if;

  -- Deleting an invoice still leaves its link to be closed. Only a draft can go.
  insert into public.invoices (id, company_id, customer_id, invoice_number, amount, status, created_by)
    values (gen_random_uuid(), v_company, v_customer, 'CO-2', 50, 'draft', v_admin) returning id into v_inv;
  r := public.reserve_invoice_checkout(v_company, v_inv, 'app', 'acct_A');
  perform public.attach_invoice_checkout((r->>'id')::uuid, 'cs_4', 'https://x/4');
  delete from public.invoices where id = v_inv;
  if (select state from public.invoice_checkouts where id = (r->>'id')::uuid) <> 'closing' then raise exception 'deleted invoice left the link open'; end if;

  if has_function_privilege('authenticated', 'public.reserve_invoice_checkout(uuid,uuid,text,text,text)', 'execute')
     or has_table_privilege('authenticated', 'public.invoice_checkouts', 'select') then
    raise exception 'signed-in users can reach the checkout ledger';
  end if;
end $$;

select pass('one payable link per invoice, closed on every change');
select * from finish();
rollback;
