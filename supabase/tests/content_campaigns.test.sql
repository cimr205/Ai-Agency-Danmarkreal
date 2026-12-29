begin;
select plan(6);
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
select * from finish();
rollback;
