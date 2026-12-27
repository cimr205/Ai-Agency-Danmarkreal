-- Comment-to-lead: tenant from the connected account, one row per comment,
-- interest becomes a lead with a 7-day one-time private reply basis, spam
-- and own comments are never answered, tenant isolation.
begin;
select plan(9);

insert into public.companies(id, name) values
  ('8c000000-0000-0000-0000-0000000000a1', 'Social tenant A'),
  ('8c000000-0000-0000-0000-0000000000b1', 'Social tenant B');
insert into auth.users(id, email) values ('8c000000-0000-0000-0000-0000000000b2', 'social-admin-b@test.local');
update public.profiles set company_id = '8c000000-0000-0000-0000-0000000000b1' where user_id = '8c000000-0000-0000-0000-0000000000b2';
insert into public.social_comment_campaigns(company_id, platform, account_id, post_id, keywords, public_reply, private_message, created_by)
values ('8c000000-0000-0000-0000-0000000000a1', 'instagram', '9001', '18000', '{❤️}', 'Tak! Vi skriver til dig.', 'Hej! Her er dit tilbud.', null);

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
create or replace function pg_temp.ev(_comment text, _from text, _text text) returns jsonb language sql as $$
  select jsonb_build_object('platform', 'instagram', 'accountId', '9001', 'commentId', _comment, 'postId', '18000',
    'fromId', _from, 'fromName', 'bruger' || _from, 'text', _text, 'createdAt', now());
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;
grant execute on function pg_temp.ev(text, text, text) to service_role;

select pg_temp.act_as_service();
set local role service_role;

create temporary table r1 as select public.ingest_social_comment(pg_temp.ev('17801', '77', '❤️'), 'wants_offer') as res;
grant select on r1 to service_role;
select is((select res ->> 'outcome' from r1), 'lead', 'an interested commenter becomes a lead');
select is((select res ->> 'private_message' from r1), 'Hej! Her er dit tilbud.', 'the owner''s approved private message is returned');
select is(public.ingest_social_comment(pg_temp.ev('17801', '77', '❤️'), 'wants_offer') ->> 'outcome', 'duplicate',
  'a redelivered comment is not processed twice');
select is(public.ingest_social_comment(pg_temp.ev('17802', '77', '❤️ igen'), 'wants_offer') ->> 'customer_id',
  (select res ->> 'customer_id' from r1), 'the same commenter is the same lead');
select is(public.check_outreach('8c000000-0000-0000-0000-0000000000a1', 'dm', null, 'service', (select (res ->> 'customer_id')::uuid from r1)) ->> 'allowed',
  'true', 'the commenter may get the one private reply');
select is(public.mark_comment_private_reply((select (res ->> 'event_id')::uuid from r1), '8c000000-0000-0000-0000-0000000000a1')
  and not public.mark_comment_private_reply((select (res ->> 'event_id')::uuid from r1), '8c000000-0000-0000-0000-0000000000a1'),
  true, 'only one private reply per comment');
select is(public.ingest_social_comment(pg_temp.ev('17803', '9001', 'Tak for kommentaren ❤️'), 'wants_offer') ->> 'intent',
  'own_comment', 'our own replies are never treated as leads');
select is(public.ingest_social_comment(jsonb_set(pg_temp.ev('17804', '88', 'x'), '{accountId}', '"5555"'), 'wants_offer') ->> 'outcome',
  'unknown_account', 'a comment on an account nobody connected is dropped');

reset role;
select pg_temp.act_as('8c000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.social_comment_events), 0, 'tenant B sees none of tenant A''s comments');

select * from finish();
rollback;
