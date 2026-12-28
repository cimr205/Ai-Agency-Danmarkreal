-- Mission research storage: evidence required, one candidate per company,
-- existing CRM companies are not recreated, progress counts each new
-- qualified lead once, the target ends the mission, tenants are isolated.
begin;
select plan(10);

insert into public.companies(id, name) values
  ('88000000-0000-0000-0000-0000000000a1', 'Research tenant A'),
  ('88000000-0000-0000-0000-0000000000b1', 'Research tenant B');
insert into auth.users(id, email) values
  ('88000000-0000-0000-0000-0000000000a2', 'research-owner-a@test.local'),
  ('88000000-0000-0000-0000-0000000000b2', 'research-admin-b@test.local');
update public.profiles set company_id = '88000000-0000-0000-0000-0000000000a1' where user_id = '88000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '88000000-0000-0000-0000-0000000000b1' where user_id = '88000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('88000000-0000-0000-0000-0000000000a2', '88000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('88000000-0000-0000-0000-0000000000a2', 'owner', '88000000-0000-0000-0000-0000000000a1'),
  ('88000000-0000-0000-0000-0000000000b2', 'company_admin', '88000000-0000-0000-0000-0000000000b1');
insert into public.customers(id, company_id, name, company_name, email, record_type) values
  ('88000000-0000-0000-0000-0000000000c1', '88000000-0000-0000-0000-0000000000a1', 'Eksisterende Tømrer', 'Eksisterende Tømrer', '', 'lead');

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
create or replace function pg_temp.cand(_name text, _site text) returns jsonb language sql as $$
  select jsonb_build_object('source', 'brave', 'sourceRef', coalesce(_site, 'x'), 'name', _name, 'website', _site, 'country', 'DK',
    'signals', jsonb_build_array(jsonb_build_object('kind', 'web_mention',
      'evidence', jsonb_build_object('url', coalesce(_site, 'https://example.dk'), 'text', 'tømrer', 'observedAt', now()))));
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;
grant execute on function pg_temp.cand(text, text) to authenticated, service_role;

select pg_temp.act_as('88000000-0000-0000-0000-0000000000a2');
set local role authenticated;
create temporary table m as
  select id from public.create_growth_mission('Find 2 leads', 'qualified_leads', 2, now() + interval '1 day');
grant select on m to service_role, authenticated;

select throws_ok(
  $$select public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1', pg_temp.cand('A Tømrer', 'https://a.dk'), 60, '{}', true)$$,
  '42501', null, 'a user cannot store research candidates directly');

reset role;
select pg_temp.act_as_service();
set local role service_role;

select throws_ok(
  $$select public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
      jsonb_build_object('source', 'brave', 'name', 'Uden evidens', 'signals', '[]'::jsonb), 60, '{}', true)$$,
  '22023', null, 'a candidate without evidence is refused');
select is(public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
  pg_temp.cand('A Tømrer', 'https://www.a.dk/'), 60, '{matches:tømrer}', true) ->> 'outcome', 'lead_created',
  'a new qualified company becomes a lead');
select is(public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
  pg_temp.cand('A Tømrer ApS', 'https://a.dk/kontakt'), 60, '{}', true) ->> 'outcome', 'duplicate',
  'the same domain is the same company');
select is(public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
  pg_temp.cand('Eksisterende Tømrer', null), 60, '{}', true) ->> 'outcome', 'already_in_crm',
  'a company already in the CRM is not created again');
select is(public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
  pg_temp.cand('Bager Jensen', 'https://bager.dk'), 10, '{}', false) ->> 'outcome', 'not_qualified',
  'an unqualified candidate is kept as evidence but not created');
select is((select progress_value::int from public.growth_missions where id = (select id from m)), 1,
  'only the new qualified lead counted');
select is(public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
  pg_temp.cand('B Tømrer', 'https://b.dk'), 60, '{}', true) ->> 'status', 'completed',
  'reaching the target completes the mission');
select is(public.store_research_candidate((select id from m), '88000000-0000-0000-0000-0000000000a1',
  pg_temp.cand('C Tømrer', 'https://c.dk'), 60, '{}', true) ->> 'outcome', 'mission_not_active',
  'a completed mission takes no more leads');

reset role;
select pg_temp.act_as('88000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.mission_lead_candidates), 0, 'tenant B sees none of tenant A''s research');

select * from finish();
rollback;
