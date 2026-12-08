-- Tenant offers: only owners and company admins approve, the server records
-- the approval, edits send an approved offer back to draft, and tenants are
-- kept apart. Every fixture is rolled back.
begin;
select plan(14);

insert into public.companies(id, name) values
  ('82000000-0000-0000-0000-0000000000a1', 'Offers tenant A'),
  ('82000000-0000-0000-0000-0000000000b1', 'Offers tenant B');
insert into auth.users(id, email) values
  ('82000000-0000-0000-0000-0000000000a2', 'offers-admin-a@test.local'),
  ('82000000-0000-0000-0000-0000000000a3', 'offers-member-a@test.local'),
  ('82000000-0000-0000-0000-0000000000b2', 'offers-admin-b@test.local');
update public.profiles set company_id = '82000000-0000-0000-0000-0000000000a1'
  where user_id in ('82000000-0000-0000-0000-0000000000a2', '82000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = '82000000-0000-0000-0000-0000000000b1'
  where user_id = '82000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in (
  '82000000-0000-0000-0000-0000000000a2', '82000000-0000-0000-0000-0000000000a3', '82000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('82000000-0000-0000-0000-0000000000a2', 'company_admin', '82000000-0000-0000-0000-0000000000a1'),
  ('82000000-0000-0000-0000-0000000000a3', 'employee', '82000000-0000-0000-0000-0000000000a1'),
  ('82000000-0000-0000-0000-0000000000b2', 'company_admin', '82000000-0000-0000-0000-0000000000b1');

create or replace function pg_temp.act_as(_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', _user::text, true),
         set_config('request.jwt.claims', json_build_object('sub', _user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated;

-- Member of tenant A
select pg_temp.act_as('82000000-0000-0000-0000-0000000000a3');
set local role authenticated;

insert into public.tenant_offers(id, company_id, name, description, approved_by, approved_at, created_by)
values ('82000000-0000-0000-0000-0000000000f1', '82000000-0000-0000-0000-0000000000a1', 'Website', 'Nye hjemmesider',
        '82000000-0000-0000-0000-0000000000a2', now(), '82000000-0000-0000-0000-0000000000a2');
select is(
  (select row(status, approved_by, approved_at, created_by)::text from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'),
  row('draft', null::uuid, null::timestamptz, '82000000-0000-0000-0000-0000000000a3'::uuid)::text,
  'a member creates a draft, and cannot forge who approved or created it');

select throws_ok(
  $$insert into public.tenant_offers(company_id, name, status) values ('82000000-0000-0000-0000-0000000000a1', 'Sneaky', 'approved')$$,
  '42501', null, 'a member cannot insert an approved offer');
select throws_ok(
  $$update public.tenant_offers set status = 'approved' where id = '82000000-0000-0000-0000-0000000000f1'$$,
  '42501', null, 'a member cannot approve an offer');
select throws_ok(
  $$insert into public.tenant_offers(company_id, name) values ('82000000-0000-0000-0000-0000000000b1', 'Wrong tenant')$$,
  '42501', null, 'a member cannot add an offer for another tenant');

-- Admin of tenant A approves
reset role;
select pg_temp.act_as('82000000-0000-0000-0000-0000000000a2');
set local role authenticated;
update public.tenant_offers set status = 'approved', approved_by = '82000000-0000-0000-0000-0000000000a3'
  where id = '82000000-0000-0000-0000-0000000000f1';
select is(
  (select row(status, approved_by)::text from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'),
  row('approved', '82000000-0000-0000-0000-0000000000a2'::uuid)::text,
  'an admin approves, and the server records the admin as approver');
select isnt((select approved_at from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'), null, 'the approval time is recorded');

-- Admin of tenant B sees and changes nothing in tenant A
reset role;
select pg_temp.act_as('82000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*) from public.tenant_offers where company_id = '82000000-0000-0000-0000-0000000000a1'), 0::bigint,
  'another tenant cannot read the offers');
update public.tenant_offers set description = 'Overtaget' where id = '82000000-0000-0000-0000-0000000000f1';
delete from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1';
reset role;
select is((select description from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'), 'Nye hjemmesider',
  'another tenant cannot change or delete the offers');

-- Member edits the approved offer
select pg_temp.act_as('82000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select is(
  (select status from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'), 'approved',
  'members can read the approved offer');
update public.tenant_offers set description = 'Nye hjemmesider og SEO' where id = '82000000-0000-0000-0000-0000000000f1';
select is(
  (select row(status, approved_by, approved_at)::text from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'),
  row('draft', null::uuid, null::timestamptz)::text,
  'editing an approved offer sends it back to draft');
select throws_ok(
  $$update public.tenant_offers set company_id = '82000000-0000-0000-0000-0000000000b1' where id = '82000000-0000-0000-0000-0000000000f1'$$,
  '42501', null, 'an offer cannot move to another tenant');
delete from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1';
reset role;
select is((select count(*) from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'), 1::bigint,
  'a member cannot delete an offer');

-- Admin deletes
select pg_temp.act_as('82000000-0000-0000-0000-0000000000a2');
set local role authenticated;
delete from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1';
reset role;
select is((select count(*) from public.tenant_offers where id = '82000000-0000-0000-0000-0000000000f1'), 0::bigint,
  'an admin can delete an offer');

-- A readonly user cannot write
insert into public.user_roles(user_id, role, company_id)
  values ('82000000-0000-0000-0000-0000000000a3', 'readonly', '82000000-0000-0000-0000-0000000000a1');
select pg_temp.act_as('82000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select throws_ok(
  $$insert into public.tenant_offers(company_id, name) values ('82000000-0000-0000-0000-0000000000a1', 'Readonly')$$,
  '42501', null, 'a readonly user cannot add offers');
reset role;

select * from finish();
rollback;
