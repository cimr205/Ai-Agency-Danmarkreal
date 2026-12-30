-- create_manual_lead (20261231030000): one lead per address per company, under the caller's own RLS.
begin;
select plan(8);

insert into public.companies(id, name) values
  ('1ead0000-0000-0000-0000-0000000000a1', 'Lead tenant A'),
  ('1ead0000-0000-0000-0000-0000000000b1', 'Lead tenant B');
insert into auth.users(id, email) values
  ('1ead0000-0000-0000-0000-0000000000a2', 'lead-owner-a@test.local'),
  ('1ead0000-0000-0000-0000-0000000000b2', 'lead-owner-b@test.local');
update public.profiles set company_id = '1ead0000-0000-0000-0000-0000000000a1' where user_id = '1ead0000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '1ead0000-0000-0000-0000-0000000000b1' where user_id = '1ead0000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('1ead0000-0000-0000-0000-0000000000a2', '1ead0000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('1ead0000-0000-0000-0000-0000000000a2', 'owner', '1ead0000-0000-0000-0000-0000000000a1'),
  ('1ead0000-0000-0000-0000-0000000000b2', 'owner', '1ead0000-0000-0000-0000-0000000000b1');

select ok(not has_function_privilege('anon', 'public.create_manual_lead(jsonb)', 'execute'), 'anonymous callers cannot create leads');

select set_config('request.jwt.claims', '{"sub":"1ead0000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
select is((public.create_manual_lead('{"name":" Mette ","email":" Mette@Kunde.test "}')).email, 'mette@kunde.test', 'the address is stored normalised');
select throws_ok($$ select public.create_manual_lead('{"name":"Mette","email":"METTE@kunde.test"}') $$, 'P0001', 'DUPLICATE_LEAD_EMAIL', 'the same address is refused in any casing');
select throws_ok($$ select public.create_manual_lead('{"name":"x","email":"  "}') $$, '22023', 'Email required', 'an address is required');
select is((select count(*)::int from public.customers where normalized_email = 'mette@kunde.test'), 1, 'exactly one row');
select is((select record_type || '/' || status || '/' || (owner_id = created_by)::text from public.customers where normalized_email = 'mette@kunde.test'),
  'lead/new/true', 'it is a new lead owned by its creator');

reset role;
select set_config('request.jwt.claims', '{"sub":"1ead0000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
set local role authenticated;
select is((public.create_manual_lead('{"name":"Mette","email":"mette@kunde.test"}')).company_id, '1ead0000-0000-0000-0000-0000000000b1'::uuid, 'another company may have the same address');
select is((select count(*)::int from public.customers), 1, 'and sees only its own row');

select * from finish();
rollback;
