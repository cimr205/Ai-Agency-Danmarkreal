-- Regression test for ISS-002: get_dashboard_summary() must only count the
-- CALLER'S company staff and the caller's own unread mail, even when the
-- session can see other tenants (system_admin / superuser here, which bypasses
-- RLS exactly like the exposure the QA found).
-- Run: scripts/qa/run-sql-regression.sh supabase/tests/dashboard_company_scope.test.sql

begin;

do $$
declare
  v_a uuid; v_b uuid; v_ua uuid := gen_random_uuid(); v_ub uuid := gen_random_uuid(); v_ua2 uuid := gen_random_uuid();
  v_acct_a uuid; v_acct_b uuid; s jsonb; i int;
begin
  insert into auth.users (id, email) values (v_ua, 'a@scope.test'), (v_ub, 'b@scope.test'), (v_ua2, 'a2@scope.test');
  insert into public.companies (name) values ('Scope A') returning id into v_a;
  insert into public.companies (name) values ('Scope B') returning id into v_b;
  -- a trigger on auth.users may already have created the profile rows
  insert into public.profiles (user_id, email, company_id) values (v_ua, 'a@scope.test', v_a), (v_ub, 'b@scope.test', v_b), (v_ua2, 'a2@scope.test', v_a)
    on conflict (user_id) do update set company_id = excluded.company_id;

  -- Company A: 1 employee. Company B: 6 employees (the "7 vs 1" shape).
  insert into public.employee_profiles (company_id, employee_id, full_name, email) values (v_a, 'A1', 'A One', 'a1@scope.test');
  for i in 1..6 loop
    insert into public.employee_profiles (company_id, employee_id, full_name, email) values (v_b, 'B'||i, 'B '||i, 'b'||i||'@scope.test');
  end loop;

  -- Mail: user A has 1 unread; same-company colleague has 2 unread; company B has 3 unread.
  insert into public.email_accounts (user_id, company_id, email_address, access_token) values (v_ua, v_a, 'a@scope.test', 'x') returning id into v_acct_a;
  insert into public.email_accounts (user_id, company_id, email_address, access_token) values (v_ub, v_b, 'b@scope.test', 'x') returning id into v_acct_b;
  insert into public.emails (email_account_id, company_id, user_id, gmail_id, from_address, received_at, is_read) values (v_acct_a, v_a, v_ua, 'm1', 'x@x.test', now(), false);
  insert into public.emails (email_account_id, company_id, user_id, gmail_id, from_address, received_at, is_read) values (v_acct_a, v_a, v_ua2, 'm2', 'x@x.test', now(), false), (v_acct_a, v_a, v_ua2, 'm3', 'x@x.test', now(), false);
  insert into public.emails (email_account_id, company_id, user_id, gmail_id, from_address, received_at, is_read) values (v_acct_b, v_b, v_ub, 'm4', 'x@x.test', now(), false), (v_acct_b, v_b, v_ub, 'm5', 'x@x.test', now(), false), (v_acct_b, v_b, v_ub, 'm6', 'x@x.test', now(), false);

  -- Act as user A.
  perform set_config('request.jwt.claim.sub', v_ua::text, true);
  s := public.get_dashboard_summary();

  if (s->'employees'->>'total')::int <> 1 then
    raise exception '[ISS-002 employees] expected 1 (own company), got % (other tenants leaked)', s->'employees'->>'total'; end if;
  raise notice 'PASS dashboard employees are scoped to caller company (1, not 7)';

  if (s->'emails'->>'unread')::int <> 1 then
    raise exception '[ISS-002 mail] expected 1 own unread, got %', s->'emails'->>'unread'; end if;
  raise notice 'PASS dashboard unread mail is scoped to caller mailbox (1, not 6)';

  -- Act as user B: must see only B's numbers (isolation holds in both directions).
  perform set_config('request.jwt.claim.sub', v_ub::text, true);
  s := public.get_dashboard_summary();
  if (s->'employees'->>'total')::int <> 6 or (s->'emails'->>'unread')::int <> 3 then
    raise exception '[ISS-002 tenant B] expected 6 employees / 3 unread, got % / %', s->'employees'->>'total', s->'emails'->>'unread'; end if;
  raise notice 'PASS tenant B sees only its own 6 employees / 3 unread';

  raise notice 'ALL ISS-002 COMPANY SCOPE ASSERTIONS PASSED';
end $$;

rollback;
