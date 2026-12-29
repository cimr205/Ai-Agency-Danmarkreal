-- At most 10 connected social accounts per company.
begin;
select plan(7);

insert into public.companies (id, name) values
  ('88000000-0000-0000-0000-00000000000a', 'Cap A'),
  ('88000000-0000-0000-0000-00000000000b', 'Cap B');
insert into public.social_accounts (company_id, platform, external_account_id) values
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_1'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_2'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_3'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_4'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_5'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_6'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_7'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_8'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_9'),
  ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_10');

select throws_ok(
  $$insert into public.social_accounts (company_id, platform, external_account_id) values ('88000000-0000-0000-0000-00000000000a', 'instagram', 'cap_11')$$,
  'P0A10', null, 'the eleventh account is refused, across platforms');
select lives_ok(
  $$insert into public.social_accounts (company_id, platform, external_account_id) values ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_1')
    on conflict (company_id, external_account_id) do update set status = 'connected'$$,
  'syncing an existing account at the limit still works');
select lives_ok(
  $$insert into public.social_accounts (company_id, platform, external_account_id) values ('88000000-0000-0000-0000-00000000000b', 'tiktok', 'cap_other')$$,
  'another company has its own limit');
update public.social_accounts set status = 'needs_reauth' where external_account_id = 'cap_2';
select throws_ok(
  $$insert into public.social_accounts (company_id, platform, external_account_id) values ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_11')$$,
  'P0A10', null, 'an account that needs a new sign-in still takes a slot');
update public.social_accounts set status = 'disconnected' where company_id = '88000000-0000-0000-0000-00000000000a' and external_account_id = 'cap_3';
select lives_ok(
  $$insert into public.social_accounts (company_id, platform, external_account_id) values ('88000000-0000-0000-0000-00000000000a', 'tiktok', 'cap_11')$$,
  'disconnecting frees a slot');
select throws_ok(
  $$update public.social_accounts set status = 'connected' where company_id = '88000000-0000-0000-0000-00000000000a' and external_account_id = 'cap_3'$$,
  'P0A10', null, 'a disconnected account cannot come back over the limit');
select throws_ok(
  $$update public.social_accounts set company_id = '88000000-0000-0000-0000-00000000000a' where company_id = '88000000-0000-0000-0000-00000000000b'$$,
  'P0A10', null, 'an account cannot be moved into a full company');

select * from finish();
rollback;
