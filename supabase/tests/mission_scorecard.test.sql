-- Scorecard counts results from records and a mission's end writes exactly
-- one learning record with the scorecard as evidence.
begin;
select plan(7);

insert into public.companies(id, name) values
  ('8d000000-0000-0000-0000-0000000000a1', 'Score tenant A'),
  ('8d000000-0000-0000-0000-0000000000b1', 'Score tenant B');
insert into auth.users(id, email) values
  ('8d000000-0000-0000-0000-0000000000a2', 'score-owner-a@test.local'),
  ('8d000000-0000-0000-0000-0000000000b2', 'score-admin-b@test.local');
update public.profiles set company_id = '8d000000-0000-0000-0000-0000000000a1' where user_id = '8d000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '8d000000-0000-0000-0000-0000000000b1' where user_id = '8d000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('8d000000-0000-0000-0000-0000000000a2', '8d000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('8d000000-0000-0000-0000-0000000000a2', 'owner', '8d000000-0000-0000-0000-0000000000a1'),
  ('8d000000-0000-0000-0000-0000000000b2', 'company_admin', '8d000000-0000-0000-0000-0000000000b1');

create or replace function pg_temp.act_as(_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', _user::text, true),
         set_config('request.jwt.claims', json_build_object('sub', _user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create or replace function pg_temp.act_as_service() returns void language sql as $$
  select set_config('request.jwt.claim.sub', '', true),
         set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true),
         set_config('request.jwt.claim.role', 'service_role', true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;

select pg_temp.act_as('8d000000-0000-0000-0000-0000000000a2');
set local role authenticated;
create temporary table m as
  select id from public.create_growth_mission('Find kunder', 'qualified_leads', 10, now() + interval '1 day', _budget_amount => 100);
grant select on m to service_role, authenticated;

reset role;
select pg_temp.act_as_service();
set local role service_role;
select public.reserve_mission_budget((select id from m), '8d000000-0000-0000-0000-0000000000a1', 40, 'spend-1');
create temporary table c as
  select public.store_research_candidate((select id from m), '8d000000-0000-0000-0000-0000000000a1',
    jsonb_build_object('source', 'brave', 'sourceRef', 'https://a.dk', 'name', 'A Tømrer', 'website', 'https://a.dk', 'country', 'DK',
      'signals', jsonb_build_array(jsonb_build_object('kind', 'web_mention', 'evidence', jsonb_build_object('url', 'https://a.dk', 'text', 't', 'observedAt', now())))),
    60, '{}', true) as res;
select public.store_research_candidate((select id from m), '8d000000-0000-0000-0000-0000000000a1',
  jsonb_build_object('source', 'brave', 'sourceRef', 'https://b.dk', 'name', 'Bager', 'website', 'https://b.dk', 'country', 'DK',
    'signals', jsonb_build_array(jsonb_build_object('kind', 'web_mention', 'evidence', jsonb_build_object('url', 'https://b.dk', 'text', 't', 'observedAt', now())))),
  10, '{}', false);

-- A quote to the mission's lead is sent and paid (fixtures written directly).
reset role;
insert into public.quotes(id, company_id, created_by, title, status, customer_id, total)
values ('8d000000-0000-0000-0000-0000000000f1', '8d000000-0000-0000-0000-0000000000a1', '8d000000-0000-0000-0000-0000000000a2',
        'Tag', 'sent', (select (res ->> 'customer_id')::uuid from c), 5000);
insert into public.invoices(company_id, created_by, customer_id, invoice_number, amount, status, quote_id)
values ('8d000000-0000-0000-0000-0000000000a1', '8d000000-0000-0000-0000-0000000000a2', (select (res ->> 'customer_id')::uuid from c),
        'SC-1', 5000, 'paid', '8d000000-0000-0000-0000-0000000000f1');

select pg_temp.act_as('8d000000-0000-0000-0000-0000000000a2');
set local role authenticated;
create temporary table card as select public.mission_scorecard((select id from m)) as s;
select is((select (s ->> 'leads_created')::int from card), 1, 'one lead created, the unqualified one not counted');
select is((select (s ->> 'quotes_sent')::int from card), 1, 'the sent quote is counted');
select is((select (s ->> 'paid_revenue')::numeric from card), 5000::numeric, 'paid revenue comes from paid invoices');
select is((select (s ->> 'revenue_after_mission_spend')::numeric from card), 4960::numeric, 'spend is subtracted');

reset role;
select pg_temp.act_as('8d000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select throws_ok($$select public.mission_scorecard((select id from m))$$, '42501', null, 'another tenant cannot read the scorecard');

reset role;
select pg_temp.act_as('8d000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select public.set_growth_mission_status((select id from m), 'stopped');
reset role;
select is((select count(*)::int from public.growth_learning_records where evidence ->> 'mission_id' = (select id::text from m)), 1,
  'ending the mission writes one learning record');
select is((select probable_cause from public.growth_learning_records where evidence ->> 'mission_id' = (select id::text from m)),
  'stopped_by_owner', 'the record says why it ended');

select * from finish();
rollback;
