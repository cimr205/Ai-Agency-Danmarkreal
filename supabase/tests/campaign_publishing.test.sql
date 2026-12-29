-- Campaign publishing and YouTube replies: a post can only use the company's
-- own file, and comments are ingested by the server alone.
begin;
select plan(7);

insert into public.companies (id, name) values ('87000000-0000-0000-0000-00000000000a', 'Publish A');
insert into public.social_accounts (id, company_id, platform, external_account_id, username) values
  ('87000000-0000-0000-0000-0000000000c1', '87000000-0000-0000-0000-00000000000a', 'youtube', 'yt_a', 'brand_a');

select lives_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_kind, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('87000000-0000-0000-0000-00000000000a', '87000000-0000-0000-0000-0000000000c1', 'youtube', 'content_campaign', 'x',
            'content-media:87000000-0000-0000-0000-00000000000a/f.mp4', 'video/mp4', 'x', 'content-campaign@1', 'claude-sonnet-5-5', 'h', 'k-own')$$,
  'a campaign post may use the company''s own file');
select throws_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_kind, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('87000000-0000-0000-0000-00000000000a', '87000000-0000-0000-0000-0000000000c1', 'youtube', 'content_campaign', 'x',
            'content-media:87000000-0000-0000-0000-00000000000b/f.mp4', 'video/mp4', 'x', 'content-campaign@1', 'claude-sonnet-5-5', 'h', 'k-other')$$,
  '23514', null, 'but not another company''s file');

insert into public.social_comment_campaigns (id, company_id, platform, account_id, post_id, keywords, public_reply) values
  ('87000000-0000-0000-0000-0000000000e1', '87000000-0000-0000-0000-00000000000a', 'youtube', 'yt_a', 'pub-1', '{PRIS}', 'Se linket');

select ok(not has_function_privilege('authenticated', 'public.ingest_openpost_comment(uuid,jsonb,text)', 'execute'),
  'members cannot ingest comments');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.ingest_openpost_comment('87000000-0000-0000-0000-0000000000e1',
  '{"commentId":"op-1","fromId":"u1","fromName":"Bo","text":"PRIS tak"}', 'wants_offer') ->> 'outcome', 'lead', 'a keyword comment becomes a lead');
select is(public.ingest_openpost_comment('87000000-0000-0000-0000-0000000000e1',
  '{"commentId":"op-1","fromId":"u1","text":"PRIS tak"}', 'wants_offer') ->> 'outcome', 'duplicate', 'the same comment is stored once');
select is((select count(*)::int from public.customers where company_id = '87000000-0000-0000-0000-00000000000a'), 1, 'one lead');
select is(public.social_reply_window('87000000-0000-0000-0000-00000000000a',
  (select id from public.customers where company_id = '87000000-0000-0000-0000-00000000000a')) ->> 'open', 'false',
  'a YouTube comment never opens a direct-message window');

select * from finish();
rollback;
