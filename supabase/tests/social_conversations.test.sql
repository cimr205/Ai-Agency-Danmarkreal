-- Facebook/Instagram conversations: a DM opens or joins the customer's
-- journey and wakes the closer; Meta's 24-hour window and the single
-- private reply within 7 days decide whether we may answer; "stop" ends it;
-- tenant isolation.
begin;
select plan(16);

insert into public.companies(id, name) values
  ('8d000000-0000-0000-0000-0000000000a1', 'DM tenant A'),
  ('8d000000-0000-0000-0000-0000000000b1', 'DM tenant B');
insert into auth.users(id, email) values ('8d000000-0000-0000-0000-0000000000b2', 'dm-b@test.local');
update public.profiles set company_id = '8d000000-0000-0000-0000-0000000000b1' where user_id = '8d000000-0000-0000-0000-0000000000b2';
insert into public.social_comment_campaigns(company_id, platform, account_id, post_id, keywords, created_by)
values ('8d000000-0000-0000-0000-0000000000a1', 'instagram', '7001', '19000', '{pris}', null);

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
create or replace function pg_temp.dm(_mid text, _from text, _text text, _at timestamptz default now()) returns jsonb language sql as $$
  select jsonb_build_object('platform', 'instagram', 'accountId', '7001', 'contactId', _from, 'externalId', _mid, 'text', _text, 'at', _at);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;
grant execute on function pg_temp.dm(text, text, text, timestamptz) to service_role;

select pg_temp.act_as_service();
set local role service_role;

-- 1. A DM from a new person becomes a lead whose journey is in dialogue.
create temporary table m1 as select public.record_social_message(pg_temp.dm('mid.1', '501', 'Hej, hvad koster det?')) as r;
grant select on m1 to service_role;
select is((select r ->> 'outcome' from m1), 'stored', 'the first DM is stored');
select is((select stage from public.sales_journeys where customer_id = (select (r ->> 'customer_id')::uuid from m1)), 'responded',
  'a DM opens a journey that is already in dialogue');
select is((select acquisition_source from public.customers where id = (select (r ->> 'customer_id')::uuid from m1)), 'social_dm',
  'the lead remembers it came from a DM');
select is(public.record_social_message(pg_temp.dm('mid.1', '501', 'Hej, hvad koster det?')) ->> 'outcome', 'duplicate',
  'a redelivered webhook is stored once');
select is(public.record_social_message(pg_temp.dm('mid.2', '501', 'Og hvornår kan I?')) ->> 'customer_id',
  (select r ->> 'customer_id' from m1), 'the same person is the same customer');
select is((select next_action from public.sales_journeys where customer_id = (select (r ->> 'customer_id')::uuid from m1)), 'closer.reply',
  'a new message wakes the closer');

-- 2. The 24-hour window.
select is(public.social_reply_window('8d000000-0000-0000-0000-0000000000a1', (select (r ->> 'customer_id')::uuid from m1)) ->> 'mode',
  'standard', 'inside 24 hours we may answer in the conversation');
create temporary table m3 as select public.record_social_message(pg_temp.dm('mid.3', '502', 'Hej', now() - interval '25 hours')) as r;
grant select on m3 to service_role;
select is(public.social_reply_window('8d000000-0000-0000-0000-0000000000a1', (select (r ->> 'customer_id')::uuid from m3)) ->> 'reason',
  'window_closed', 'after 24 hours without a new message we may not answer');

-- 3. One private reply to a comment within 7 days.
create temporary table c1 as select public.ingest_social_comment(jsonb_build_object('platform', 'instagram', 'accountId', '7001',
  'commentId', '18501', 'postId', '19000', 'fromId', '503', 'fromName', 'kunde503', 'text', 'pris?', 'createdAt', now() - interval '2 days'), 'wants_offer') as r;
grant select on c1 to service_role;
select is(public.social_reply_window('8d000000-0000-0000-0000-0000000000a1', (select (r ->> 'customer_id')::uuid from c1)) ->> 'mode',
  'private_reply', 'a commenter may get one private reply');
select public.record_social_message(jsonb_build_object('platform', 'instagram', 'accountId', '7001', 'contactId', '503', 'direction', 'outbound',
  'customerId', (select r ->> 'customer_id' from c1), 'kind', 'private_reply', 'commentEventId', (select r ->> 'event_id' from c1),
  'externalId', 'out.1', 'text', 'Hej! Her er prisen.'));
select is(public.social_reply_window('8d000000-0000-0000-0000-0000000000a1', (select (r ->> 'customer_id')::uuid from c1)) ->> 'open',
  'false', 'after the private reply nothing more until the person answers');
select ok((select last_outbound_at is not null from public.sales_journeys where customer_id = (select (r ->> 'customer_id')::uuid from c1)),
  'our reply is recorded on the journey');
select public.record_social_message(pg_temp.dm('mid.4', '503', 'Super, hvornår kan I komme?'));
select is(public.social_reply_window('8d000000-0000-0000-0000-0000000000a1', (select (r ->> 'customer_id')::uuid from c1)) ->> 'mode',
  'standard', 'their answer opens the 24-hour window');

-- 4. Stop ends it.
select public.record_social_message(pg_temp.dm('mid.5', '501', 'Stop'));
select is((select stage from public.sales_journeys where customer_id = (select (r ->> 'customer_id')::uuid from m1)), 'opted_out',
  '"stop" in a DM ends the journey');
select is(public.social_reply_window('8d000000-0000-0000-0000-0000000000a1', (select (r ->> 'customer_id')::uuid from m1)) ->> 'reason',
  'opted_out', 'and nothing more is sent');

-- 5. Outbound only for the account's own customers; tenant isolation.
select throws_ok($$select public.record_social_message(jsonb_build_object('platform', 'instagram', 'accountId', '7001', 'contactId', '1',
  'direction', 'outbound', 'customerId', gen_random_uuid(), 'externalId', 'x'))$$, '42501', null, 'an outbound message needs a customer of that company');
reset role;
select pg_temp.act_as('8d000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.social_messages), 0, 'tenant B sees none of tenant A''s messages');

select * from finish();
rollback;
