begin;
select plan(11);
select ok(not has_table_privilege('authenticated', 'public.social_comment_campaigns', 'insert'),
  'a signed-in user cannot register an account id directly');
select ok(not has_table_privilege('authenticated', 'public.content_campaigns', 'insert'),
  'drafts are created by the server');
select ok(has_column_privilege('authenticated', 'public.content_campaigns', 'variants', 'update'),
  'drafts can be edited');
select ok(not has_column_privilege('authenticated', 'public.content_campaigns', 'company_id', 'update'),
  'a campaign cannot be moved to another company');
select ok(not has_function_privilege('authenticated', 'public.claim_comment_reply(uuid,uuid)', 'execute'),
  'only the server can claim a reply');
select ok(not has_table_privilege('authenticated', 'public.social_reply_claims', 'select'),
  'claims are not readable by users');
select ok(not has_table_privilege('authenticated', 'public.content_campaigns', 'truncate'),
  'users cannot empty the drafts');

insert into public.companies(id, name) values ('85000000-0000-0000-0000-00000000000a', 'Rules');
insert into public.meta_connections(company_id, status) values ('85000000-0000-0000-0000-00000000000a', 'connected');
insert into public.social_comment_campaigns(id, company_id, platform, account_id, post_id, keywords, public_reply, active, activated_at)
values ('85000000-0000-0000-0000-0000000000c1', '85000000-0000-0000-0000-00000000000a', 'instagram', '111', '222',
        array['guide'], 'Sent', true, now());
insert into public.social_comment_events(id, company_id, platform, account_id, comment_id, post_id, from_id, text, commented_at, intent, campaign_id)
values
  ('85000000-0000-0000-0000-0000000000e1', '85000000-0000-0000-0000-00000000000a', 'instagram', '111', '1', '222', '9', 'guide please',
   now() - interval '1 hour', 'wants_offer', '85000000-0000-0000-0000-0000000000c1'),
  ('85000000-0000-0000-0000-0000000000e2', '85000000-0000-0000-0000-00000000000a', 'instagram', '111', '2', '222', '8', 'nice',
   now() + interval '1 minute', 'wants_offer', '85000000-0000-0000-0000-0000000000c1');

set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select is(public.claim_comment_reply('85000000-0000-0000-0000-0000000000e1', '85000000-0000-0000-0000-00000000000a'),
  'before_activation', 'an older comment is not answered when the reply is turned on');
select is(public.claim_comment_reply('85000000-0000-0000-0000-0000000000e2', '85000000-0000-0000-0000-00000000000a'),
  'no_rule', 'a comment without the keyword is not answered');
reset role;
select is((select active from public.social_comment_campaigns where id = '85000000-0000-0000-0000-0000000000c1'), true,
  'the rule is on while Meta is connected');
update public.meta_connections set status = 'disconnected' where company_id = '85000000-0000-0000-0000-00000000000a';
select is((select active from public.social_comment_campaigns where id = '85000000-0000-0000-0000-0000000000c1'), false,
  'disconnecting Meta turns the rule off');
select * from finish();
rollback;
