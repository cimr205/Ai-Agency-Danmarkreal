-- Leads from the manual search enter the growth engine only by a member's
-- approval, count once, stay inside the tenant, and are never contactable
-- without a recorded basis. A reached goal does not freeze its customers.
begin;
select plan(30);

insert into public.companies(id, name) values
  ('8f000000-0000-0000-0000-0000000000a1', 'Connect tenant A'), ('8f000000-0000-0000-0000-0000000000b1', 'Connect tenant B');
-- The engine only works for companies with access. Billing fields are server-owned.
do $$ begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.companies set trial_ends_at = now() + interval '30 days'
   where id in ('8f000000-0000-0000-0000-0000000000a1', '8f000000-0000-0000-0000-0000000000b1');
  perform set_config('request.jwt.claim.role', '', true);
end $$;
insert into auth.users(id, email) values
  ('8f000000-0000-0000-0000-0000000000a2', 'connect-a@test.local'), ('8f000000-0000-0000-0000-0000000000b2', 'connect-b@test.local');
update public.profiles set company_id = '8f000000-0000-0000-0000-0000000000a1' where user_id = '8f000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '8f000000-0000-0000-0000-0000000000b1' where user_id = '8f000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('8f000000-0000-0000-0000-0000000000a2', '8f000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('8f000000-0000-0000-0000-0000000000a2', 'owner', '8f000000-0000-0000-0000-0000000000a1'),
  ('8f000000-0000-0000-0000-0000000000b2', 'owner', '8f000000-0000-0000-0000-0000000000b1');
insert into public.customers(id, company_id, name, company_name, email, record_type, status, tags, attribution) values
  ('8f000000-0000-0000-0000-0000000000c1', '8f000000-0000-0000-0000-0000000000a1', 'Rør ApS', 'Rør ApS', 'info@roer.test', 'lead', 'new', '{lead-gen}', '{"website_domain":"roer.test"}'),
  ('8f000000-0000-0000-0000-0000000000c2', '8f000000-0000-0000-0000-0000000000a1', 'Tag ApS', 'Tag ApS', '', 'lead', 'new', '{lead-gen}', '{}'),
  ('8f000000-0000-0000-0000-0000000000c3', '8f000000-0000-0000-0000-0000000000a1', 'Mur ApS', 'Mur ApS', 'info@mur.test', 'lead', 'new', '{}', '{}'),
  ('8f000000-0000-0000-0000-0000000000d1', '8f000000-0000-0000-0000-0000000000b1', 'Fremmed ApS', 'Fremmed ApS', 'x@fremmed.test', 'lead', 'new', '{}', '{}');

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
create or replace function pg_temp.stage(_c text) returns text language sql security definer as $$
  select stage from public.sales_journeys where customer_id = ('8f000000-0000-0000-0000-0000000000' || _c)::uuid
$$;
create or replace function pg_temp.claimed(_c text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(public.claim_due_journeys('w-' || gen_random_uuid(), 200, 200)) e
    where e #>> '{journey,customer_id}' = '8f000000-0000-0000-0000-0000000000' || _c)
$$;
grant execute on function pg_temp.act_as(uuid), pg_temp.act_as_service(), pg_temp.stage(text), pg_temp.claimed(text) to authenticated, service_role;

select ok(not has_function_privilege('anon', 'public.qualify_leads(uuid[],uuid)', 'execute'), 'anon cannot qualify');
select ok(not has_function_privilege('anon', 'public.record_customer_consent(uuid,text,timestamptz,text)', 'execute'), 'anon cannot record consent');
select ok(not has_function_privilege('authenticated', 'public.mission_progress_apply(uuid,uuid,numeric,text,jsonb)', 'execute'), 'members cannot write progress directly');
select is(pg_temp.stage('c1'), 'discovered', 'an imported lead starts unapproved');

select pg_temp.act_as('8f000000-0000-0000-0000-0000000000a2');
set local role authenticated;
create temporary table m as select id from public.create_growth_mission('Find 2 leads', 'qualified_leads', 2, now() + interval '1 day');
create temporary table m2 as select id from public.create_growth_mission('Andet mål', 'qualified_leads', 5, now() + interval '1 day');
grant select on m, m2 to service_role, authenticated;

select is(public.qualify_leads(array['8f000000-0000-0000-0000-0000000000c1']::uuid[], (select id from m)) ->> 'added_to_mission', '1', 'a lead joins the mission');
select is(pg_temp.stage('c1'), 'qualified', 'approval qualifies the lead');
select is((select progress_value from public.growth_missions where id = (select id from m)), 1::numeric, 'it counts as progress');
select is((select dedupe_key from public.mission_lead_candidates where customer_id = '8f000000-0000-0000-0000-0000000000c1'), 'domain:roer.test', 'it is keyed like researched companies');
select is(public.qualify_leads(array['8f000000-0000-0000-0000-0000000000c1']::uuid[], (select id from m)) ->> 'added_to_mission', '0', 'a repeat adds nothing');
select is((select progress_value from public.growth_missions where id = (select id from m)), 1::numeric, 'a repeat counts nothing');
select is(public.qualify_leads(array['8f000000-0000-0000-0000-0000000000c1']::uuid[], (select id from m2)) ->> 'in_other_mission', '1', 'a lead stays with its first mission');
select is(public.qualify_leads(array['8f000000-0000-0000-0000-0000000000d1']::uuid[]) ->> 'found', '0', 'another company''s lead is not found');
select is((public.check_outreach('8f000000-0000-0000-0000-0000000000a1', 'email', 'info@roer.test', 'marketing', '8f000000-0000-0000-0000-0000000000c1') ->> 'allowed'), 'false',
  'approval gives no right to send marketing');
select throws_ok($$select public.qualify_leads('{}'::uuid[])$$, '22023', null, 'an empty list is refused');

-- Consent
select throws_ok($$select public.record_customer_consent('8f000000-0000-0000-0000-0000000000c1', 'phone', now(), 'ja')$$, '22023', null, 'consent needs a description');
select throws_ok($$select public.record_customer_consent('8f000000-0000-0000-0000-0000000000c1', 'found_online', now(), 'Adressen stod på nettet')$$, '22023', null, 'a found address is no consent');
select throws_ok($$select public.record_customer_consent('8f000000-0000-0000-0000-0000000000c1', 'phone', now() + interval '1 day', 'Ville gerne have tilbud')$$, '22023', null, 'consent cannot be in the future');
select throws_ok($$select public.record_customer_consent('8f000000-0000-0000-0000-0000000000c2', 'phone', now(), 'Ville gerne have tilbud')$$, '22023', null, 'consent needs an address');
select throws_ok($$select public.record_customer_consent('8f000000-0000-0000-0000-0000000000d1', 'phone', now(), 'Ville gerne have tilbud')$$, 'P0002', null, 'no consent for another company''s lead');
create temporary table basis as select public.record_customer_consent('8f000000-0000-0000-0000-0000000000c1', 'phone', now() - interval '1 day', 'Ville gerne have tilbud på mail') as id;
select is(pg_temp.stage('c1'), 'contact_eligible', 'consent makes the lead contactable');
select is((select evidence ->> 'recorded_by' from public.contact_bases where id = (select id from basis)), '8f000000-0000-0000-0000-0000000000a2', 'the evidence names who recorded it');
select is(public.record_customer_consent('8f000000-0000-0000-0000-0000000000c1', 'phone', now(), 'Ville gerne have tilbud på mail'), (select id from basis), 'a repeat reuses the consent');
select public.withdraw_contact_basis('8f000000-0000-0000-0000-0000000000a1', 'info@mur.test', 'stop');
select throws_ok($$select public.record_customer_consent('8f000000-0000-0000-0000-0000000000c3', 'phone', now(), 'Ville gerne have tilbud')$$, '55000', null, 'an opted-out person is not signed up again');

-- The goal is reached: the customers go on.
select is(public.qualify_leads(array['8f000000-0000-0000-0000-0000000000c2']::uuid[], (select id from m)) ->> 'added_to_mission', '1', 'the second lead reaches the target');
select is((select status from public.growth_missions where id = (select id from m)), 'completed', 'the mission completes');
select throws_ok($$select public.qualify_leads(array['8f000000-0000-0000-0000-0000000000c3']::uuid[], (select id from m))$$, '55000', null, 'a completed mission takes no more leads');

reset role;
select pg_temp.act_as_service();
set local role service_role;
select ok(pg_temp.claimed('c1'), 'a completed mission still serves its customers');

reset role;
update public.sales_journeys set lease_until = null, next_action_at = now() where customer_id = '8f000000-0000-0000-0000-0000000000c1';
update public.growth_missions set status = 'failed' where id = (select id from m);
set local role service_role;
select ok(not pg_temp.claimed('c1'), 'a missed deadline stops new outreach');
reset role;
update public.sales_journeys set stage = 'responded', next_action = 'closer.reply', lease_until = null, next_action_at = now() where customer_id = '8f000000-0000-0000-0000-0000000000c1';
set local role service_role;
select ok(pg_temp.claimed('c1'), 'but a customer who wrote still gets an answer');
reset role;
update public.sales_journeys set lease_until = null, next_action_at = now() where customer_id = '8f000000-0000-0000-0000-0000000000c1';
update public.growth_missions set status = 'stopped' where id = (select id from m);
set local role service_role;
select ok(not pg_temp.claimed('c1'), 'a stopped mission stops everything');

reset role;
select * from finish();
rollback;
