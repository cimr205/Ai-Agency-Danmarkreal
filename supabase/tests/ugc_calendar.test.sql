-- UGC calendar: tenant isolation, roles, the volume dial, preserved edits and approval.
begin;
select plan(25);

insert into auth.users (id, email) values
  ('87000000-0000-0000-0000-0000000000a1', 'ugc-owner-a@test.local'),
  ('87000000-0000-0000-0000-0000000000a2', 'ugc-employee-a@test.local'),
  ('87000000-0000-0000-0000-0000000000b1', 'ugc-owner-b@test.local');
insert into public.companies (id, name) values
  ('87000000-0000-0000-0000-00000000000a', 'Ugc A'),
  ('87000000-0000-0000-0000-00000000000b', 'Ugc B');
update public.profiles set company_id = '87000000-0000-0000-0000-00000000000a' where user_id in ('87000000-0000-0000-0000-0000000000a1','87000000-0000-0000-0000-0000000000a2');
update public.profiles set company_id = '87000000-0000-0000-0000-00000000000b' where user_id = '87000000-0000-0000-0000-0000000000b1';
insert into public.user_roles (user_id, role, company_id) values
  ('87000000-0000-0000-0000-0000000000a1', 'owner', '87000000-0000-0000-0000-00000000000a'),
  ('87000000-0000-0000-0000-0000000000a2', 'employee', '87000000-0000-0000-0000-00000000000a'),
  ('87000000-0000-0000-0000-0000000000b1', 'owner', '87000000-0000-0000-0000-00000000000b');

select ok(not has_function_privilege('authenticated', 'public.ugc_fill_calendar(uuid)', 'EXECUTE'), 'clients cannot fill another company''s calendar');
select ok(not has_function_privilege('anon', 'public.ugc_save_plan(integer, integer, integer[], text[], text, text, boolean)', 'EXECUTE'), 'anon cannot save a plan');

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '87000000-0000-0000-0000-0000000000a2', true);
set local role authenticated;
select throws_ok($$select public.ugc_save_plan(0, 3, '{1,3,5}', '{11:00}', 'da', '', false)$$, '42501', null, 'an employee cannot change the plan');

select set_config('request.jwt.claim.sub', '87000000-0000-0000-0000-0000000000a1', true);
select lives_ok($$select public.ugc_save_plan(0, 3, '{1,2,3,4,5,6,7}', '{11:00}', 'da', 'Murer i Aarhus', false)$$, 'the owner saves a plan');
select is((select count(*)::int from public.ugc_items), 12, '3 videos a week gives 12 slots in 28 days');
select ok((select bool_and(to_char(scheduled_for at time zone 'Europe/Copenhagen', 'HH24:MI') = '11:00') from public.ugc_items), 'every slot is at the chosen Danish time, across DST');
select ok((select bool_and(scheduled_for > now()) from public.ugc_items), 'no slot is in the past');
select throws_ok($$insert into public.ugc_items (company_id, slot_at, scheduled_for) values ('87000000-0000-0000-0000-00000000000a', now(), now())$$, '42501', null, 'clients cannot write items directly');

select lives_ok($$select public.ugc_refresh_calendar()$$, 'refresh runs');
select is((select count(*)::int from public.ugc_items), 12, 'refreshing does not duplicate slots');

select throws_ok($$select public.ugc_save_plan(0, 5, '{1}', '{11:00}', 'da', '', false)$$, 'P0001', 'ugc_changed_meanwhile', 'a plan saved from a stale editor is refused');
select throws_ok($$select public.ugc_update_item((select id from public.ugc_items order by scheduled_for limit 1), 1, '', 'x', (select scheduled_for from public.ugc_items order by scheduled_for offset 1 limit 1))$$, 'P0001', 'ugc_time_taken', 'two videos cannot share a publishing time');
select lives_ok($$select public.ugc_update_item((select id from public.ugc_items order by scheduled_for offset 11 limit 1), 1, '', E'\n\t', (select scheduled_for from public.ugc_items order by scheduled_for offset 11 limit 1))$$, 'saving a blank script works');
select throws_ok($$select public.ugc_set_item_status((select id from public.ugc_items order by scheduled_for offset 11 limit 1), 2, 'approved')$$, 'P0001', 'ugc_script_missing', 'a whitespace-only script cannot be approved');

-- edit the first item, then turn the dial down to zero
select lives_ok($$select public.ugc_update_item((select id from public.ugc_items order by scheduled_for limit 1), 1, 'Tag', 'Hej, jeg er en AI-vært.', (select scheduled_for from public.ugc_items order by scheduled_for limit 1))$$, 'an item gets a script');
select throws_ok($$select public.ugc_update_item((select id from public.ugc_items where status = 'scripted'), 1, 'x', 'y', now() + interval '1 day')$$, 'P0001', 'ugc_changed_meanwhile', 'a stale version is refused');
select throws_ok($$select public.ugc_update_item((select id from public.ugc_items where status = 'scripted'), 2, 'x', 'y', now() - interval '1 minute')$$, 'P0001', 'ugc_time_in_past', 'a video cannot be moved into the past');
select lives_ok($$select public.ugc_set_item_status((select id from public.ugc_items where status = 'scripted'), 2, 'approved')$$, 'the owner approves it');
select public.ugc_set_item_status((select id from public.ugc_items where edited and status = 'planned'), 2, 'cancelled');
select lives_ok($$select public.ugc_save_plan(1, 0, '{1}', '{11:00}', 'da', '', false)$$, 'the dial goes to zero');
select is((select count(*)::int from public.ugc_items where status <> 'cancelled'), 1, 'only the approved item is kept');
select lives_ok($$select public.ugc_update_item((select id from public.ugc_items where status = 'approved'), 3, 'Tag', 'Ny tekst', (select scheduled_for from public.ugc_items where status = 'approved'))$$, 'an approved item can be edited');
select is((select status from public.ugc_items where status <> 'cancelled'), 'scripted', 'editing drops the approval');

-- a kept video counts towards its week when the dial is 1
select public.ugc_save_plan(2, 1, '{1,2,3,4,5,6,7}', '{11:00}', 'da', '', false);
select is((
  select count(*)::int from public.ugc_items i, (select date_trunc('week', scheduled_for at time zone 'Europe/Copenhagen') as wk from public.ugc_items where status = 'scripted') k
  where i.status <> 'cancelled' and date_trunc('week', i.scheduled_for at time zone 'Europe/Copenhagen') = k.wk
), 1, 'the week of a kept video gets no extra one');

select set_config('request.jwt.claim.sub', '87000000-0000-0000-0000-0000000000b1', true);
select is((select count(*)::int from public.ugc_items), 0, 'B cannot see A''s calendar');
select throws_ok($$select public.ugc_set_item_status('87000000-0000-0000-0000-0000000000ff', 1, 'cancelled')$$, 'P0001', 'ugc_changed_meanwhile', 'B cannot act on an item outside its company');
reset role;

select * from finish();
rollback;
