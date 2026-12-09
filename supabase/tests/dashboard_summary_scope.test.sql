-- RC-008: a system admin's own dashboard must count only their own company's
-- team and their own unread mail, although RLS lets system_admin read every
-- tenant's employee_profiles and emails. Regression: 20261028094320 recreated
-- get_dashboard_summary() without the scopes from 20261028000003.
begin;
select plan(3);

insert into auth.users (id, email) values
  ('85000000-0000-0000-0000-000000000009', 'dash-admin@test.local');
insert into public.companies (id, name) values
  ('85000000-0000-0000-0000-000000000001', 'Dashboard scope A'),
  ('85000000-0000-0000-0000-000000000002', 'Dashboard scope B');
update public.profiles set company_id = '85000000-0000-0000-0000-000000000001'
  where user_id = '85000000-0000-0000-0000-000000000009';
insert into public.user_roles (user_id, role) values
  ('85000000-0000-0000-0000-000000000009', 'system_admin');

insert into public.employee_profiles (company_id, full_name, email, employee_id, created_by, is_active) values
  ('85000000-0000-0000-0000-000000000001', 'A One', 'a1@test.local', 'D-001', '85000000-0000-0000-0000-000000000009', true),
  ('85000000-0000-0000-0000-000000000002', 'B One', 'b1@test.local', 'D-001', '85000000-0000-0000-0000-000000000009', true),
  ('85000000-0000-0000-0000-000000000002', 'B Two', 'b2@test.local', 'D-002', '85000000-0000-0000-0000-000000000009', true);

select set_config('request.jwt.claim.sub', '85000000-0000-0000-0000-000000000009', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

-- Precondition: RLS really does expose the other tenant to this admin.
select ok(
  (select count(*) from public.employee_profiles
     where company_id in ('85000000-0000-0000-0000-000000000001', '85000000-0000-0000-0000-000000000002')) = 3,
  'system admin can read both tenants'' employees (so the function must scope itself)');

select is(
  (public.get_dashboard_summary() -> 'employees' ->> 'total')::int,
  1,
  'dashboard Team counts only the caller''s own company');

select is(
  (public.get_dashboard_summary() -> 'employees' ->> 'active')::int,
  1,
  'dashboard active Team counts only the caller''s own company');

select * from finish();
rollback;
