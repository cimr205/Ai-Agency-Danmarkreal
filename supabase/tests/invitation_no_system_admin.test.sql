-- A tenant must never be able to hand out the global system_admin role.
begin;
select plan(5);

insert into auth.users (id, email) values
  ('87000000-0000-0000-0000-0000000000a1', 'invite-admin@test.local');
insert into public.companies (id, name) values
  ('87000000-0000-0000-0000-00000000000a', 'Invite A');
update public.profiles set company_id = '87000000-0000-0000-0000-00000000000a' where user_id = '87000000-0000-0000-0000-0000000000a1';
insert into public.user_roles (user_id, role, company_id) values
  ('87000000-0000-0000-0000-0000000000a1', 'company_admin', '87000000-0000-0000-0000-00000000000a');

select set_config('request.jwt.claim.sub', '87000000-0000-0000-0000-0000000000a1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select throws_ok(
  $$select public.create_invitation('evil@test.local', 'system_admin')$$,
  '23514', null, 'create_invitation refuses system_admin');
select throws_ok(
  $$insert into public.invitations (company_id, email, role, token_hash, invited_by, expires_at)
    values ('87000000-0000-0000-0000-00000000000a', 'evil@test.local', 'system_admin', 'hash-evil', '87000000-0000-0000-0000-0000000000a1', now() + interval '1 day')$$,
  '23514', null, 'a direct insert cannot carry system_admin');
select lives_ok(
  $$select public.create_invitation('colleague@test.local', 'employee')$$,
  'ordinary invitations still work');
select throws_ok(
  $$update public.invitations set role = 'system_admin' where email = 'colleague@test.local'$$,
  '23514', null, 'an invitation cannot be upgraded to system_admin');
select is(
  (select count(*)::int from public.invitations where role = 'system_admin'),
  0, 'no system_admin invitation exists');

select * from finish();
rollback;
