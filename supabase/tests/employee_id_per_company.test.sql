-- Employee numbers are unique per company, not across the platform.
begin;
select plan(4);

insert into auth.users (id, email) values
  ('84000000-0000-0000-0000-000000000009', 'empno@test.local');
insert into public.companies(id, name) values
  ('84000000-0000-0000-0000-000000000001', 'Employee numbers A'),
  ('84000000-0000-0000-0000-000000000002', 'Employee numbers B');

insert into public.employee_profiles (company_id, full_name, email, employee_id, created_by) values
  ('84000000-0000-0000-0000-000000000001', 'A One', 'a1@test.local', 'EMP-001', '84000000-0000-0000-0000-000000000009');

select lives_ok(
  $$insert into public.employee_profiles (company_id, full_name, email, employee_id, created_by) values
    ('84000000-0000-0000-0000-000000000002', 'B One', 'b1@test.local', 'EMP-001', '84000000-0000-0000-0000-000000000009')$$,
  'two companies can both have EMP-001');

select throws_ok(
  $$insert into public.employee_profiles (company_id, full_name, email, employee_id, created_by) values
    ('84000000-0000-0000-0000-000000000001', 'A Two', 'a2@test.local', 'EMP-001', '84000000-0000-0000-0000-000000000009')$$,
  '23505', null, 'one company cannot use EMP-001 twice');

select hasnt_index('public', 'employee_profiles', 'employee_profiles_employee_id_key', 'platform-wide constraint is gone');
select hasnt_index('public', 'employee_profiles', 'idx_employee_profiles_employee_id', 'platform-wide index is gone');

select * from finish();
rollback;
