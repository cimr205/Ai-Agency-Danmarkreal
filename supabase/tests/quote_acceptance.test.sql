-- Quote acceptance: only via a valid link, only for the exact version sent,
-- once, with evidence; deal close evidence; tenant isolation.
begin;
select plan(11);

insert into public.companies(id, name) values
  ('8a000000-0000-0000-0000-0000000000a1', 'Quote tenant A'),
  ('8a000000-0000-0000-0000-0000000000b1', 'Quote tenant B');
insert into auth.users(id, email) values
  ('8a000000-0000-0000-0000-0000000000a2', 'quote-owner-a@test.local'),
  ('8a000000-0000-0000-0000-0000000000b2', 'quote-admin-b@test.local');
update public.profiles set company_id = '8a000000-0000-0000-0000-0000000000a1' where user_id = '8a000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '8a000000-0000-0000-0000-0000000000b1' where user_id = '8a000000-0000-0000-0000-0000000000b2';
insert into public.deals(id, company_id, created_by, title) values
  ('8a000000-0000-0000-0000-0000000000d1', '8a000000-0000-0000-0000-0000000000a1', '8a000000-0000-0000-0000-0000000000a2', 'Tagrenovering');
insert into public.quotes(id, company_id, created_by, title, status, deal_id, lines, subtotal, vat_amount, total, valid_until) values
  ('8a000000-0000-0000-0000-0000000000f1', '8a000000-0000-0000-0000-0000000000a1', '8a000000-0000-0000-0000-0000000000a2',
   'Tagrenovering', 'sent', '8a000000-0000-0000-0000-0000000000d1', '[{"description":"Tag","quantity":1,"unit_price":80000}]', 80000, 20000, 100000, current_date + 30),
  ('8a000000-0000-0000-0000-0000000000f2', '8a000000-0000-0000-0000-0000000000a1', '8a000000-0000-0000-0000-0000000000a2',
   'Kladde', 'draft', null, '[]', 0, 0, 0, null);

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
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;

select pg_temp.act_as('8a000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select throws_ok(
  $$select public.issue_quote_acceptance_link('8a000000-0000-0000-0000-0000000000f2', repeat('a', 64))$$,
  '55000', null, 'a draft quote cannot be sent for acceptance');
select lives_ok(
  $$select public.issue_quote_acceptance_link('8a000000-0000-0000-0000-0000000000f1', repeat('b', 64))$$,
  'a sent quote gets an acceptance link');
select lives_ok(
  $$select public.issue_quote_acceptance_link('8a000000-0000-0000-0000-0000000000f1', repeat('c', 64))$$,
  'a new link can be issued');

reset role;
select pg_temp.act_as_service();
set local role service_role;
select is(public.accept_quote_by_token(repeat('b', 64), 'Anne Kunde', 'ip', 'ua') ->> 'status', 'replaced',
  'an older link stops working when a new one is issued');
select is(public.get_quote_by_token(repeat('c', 64)) ->> 'state', 'open', 'the customer sees an open quote');
select is(public.deal_close_evidence('8a000000-0000-0000-0000-0000000000a1', '8a000000-0000-0000-0000-0000000000d1') ->> 'accepted_quote_id',
  null, 'no close evidence before acceptance');

-- The quote changes after the link was sent.
reset role;
update public.quotes set total = 90000 where id = '8a000000-0000-0000-0000-0000000000f1';
select pg_temp.act_as_service();
set local role service_role;
select is(public.accept_quote_by_token(repeat('c', 64), 'Anne Kunde', 'ip', 'ua') ->> 'status', 'changed',
  'a changed quote cannot be accepted through the old link');

reset role;
update public.quotes set total = 100000 where id = '8a000000-0000-0000-0000-0000000000f1';
select pg_temp.act_as_service();
set local role service_role;
select is(public.accept_quote_by_token(repeat('c', 64), 'Anne Kunde', 'ip', 'ua') ->> 'status', 'accepted',
  'the exact version sent can be accepted');
select is(public.accept_quote_by_token(repeat('c', 64), 'Anne Kunde', 'ip', 'ua') ->> 'replay', 'true',
  'accepting twice is a replay, not a second acceptance');
select isnt(public.deal_close_evidence('8a000000-0000-0000-0000-0000000000a1', '8a000000-0000-0000-0000-0000000000d1') ->> 'accepted_quote_id',
  null, 'an accepted quote is evidence for closing the deal');

reset role;
select pg_temp.act_as('8a000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.quote_acceptances), 0, 'tenant B sees none of tenant A''s acceptances');

select * from finish();
rollback;
