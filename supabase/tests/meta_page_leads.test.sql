begin;
select plan(9);

insert into public.companies(id, name) values ('00000000-0000-4000-8000-00000000fb01', 'Meta page leads');

select set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true),
       set_config('request.jwt.claim.role', 'service_role', true);

-- A lead form with only a phone number, for a company without an ad account.
select lives_ok($$select public.ingest_meta_lead('00000000-0000-4000-8000-00000000fb01', null, 'lead-1', 'Ane', null, '+4520000001')$$,
  'a phone-only lead without an ad account is accepted');
select lives_ok($$select public.ingest_meta_lead('00000000-0000-4000-8000-00000000fb01', null, 'lead-2', 'Bo', null, '+4520000002')$$,
  'a second phone-only lead does not collide on the empty email');
select is((select count(*)::int from public.customers where company_id = '00000000-0000-4000-8000-00000000fb01'), 2,
  'both became leads');
select is((public.ingest_meta_lead('00000000-0000-4000-8000-00000000fb01', null, 'lead-1', 'Ane', null, '+4520000001')->>'idempotent_replay'), 'true',
  'a redelivered lead is recognised');
select throws_ok($$select public.ingest_meta_lead('00000000-0000-4000-8000-00000000fb01', gen_random_uuid(), 'lead-3', 'Cy', 'c@example.dk')$$,
  '42501', null, 'an ad account of another workspace is still refused');

-- A Facebook Page belongs to one workspace.
insert into public.companies(id, name) values ('00000000-0000-4000-8000-00000000fb02', 'Other workspace');
insert into public.meta_connections(id, company_id) values
  ('00000000-0000-4000-8000-00000000fc01', '00000000-0000-4000-8000-00000000fb01'),
  ('00000000-0000-4000-8000-00000000fc02', '00000000-0000-4000-8000-00000000fb02');
select ok(public.claim_meta_page('00000000-0000-4000-8000-00000000fb01', '00000000-0000-4000-8000-00000000fc01', '111', 'Side', 'c', 'i'),
  'a free page is claimed');
select ok(not public.claim_meta_page('00000000-0000-4000-8000-00000000fb02', '00000000-0000-4000-8000-00000000fc02', '111', 'Side', 'x', 'y'),
  'another workspace cannot take it');
select is((select company_id from public.meta_webhook_sources where page_id = '111'), '00000000-0000-4000-8000-00000000fb01'::uuid,
  'leads still go to the first workspace');
select ok(not has_function_privilege('authenticated', 'public.claim_meta_page(uuid,uuid,text,text,text,text)', 'EXECUTE'),
  'a browser cannot claim pages');

select * from finish();
rollback;
