-- Social publishing (OpenPost): tenant isolation (RLS), credential lock-down,
-- the atomic publish claim, payload-bound approval and idempotency.
begin;
select plan(24);

insert into auth.users (id, email) values
  ('86000000-0000-0000-0000-0000000000a1', 'social-owner-a@test.local'),
  ('86000000-0000-0000-0000-0000000000b1', 'social-employee-b@test.local');
insert into public.companies (id, name) values
  ('86000000-0000-0000-0000-00000000000a', 'Social A'),
  ('86000000-0000-0000-0000-00000000000b', 'Social B');
update public.profiles set company_id = '86000000-0000-0000-0000-00000000000a' where user_id = '86000000-0000-0000-0000-0000000000a1';
update public.profiles set company_id = '86000000-0000-0000-0000-00000000000b' where user_id = '86000000-0000-0000-0000-0000000000b1';
insert into public.user_roles (user_id, role, company_id) values
  ('86000000-0000-0000-0000-0000000000a1', 'owner', '86000000-0000-0000-0000-00000000000a'),
  ('86000000-0000-0000-0000-0000000000b1', 'employee', '86000000-0000-0000-0000-00000000000b');

insert into public.social_accounts (id, company_id, platform, external_account_id, username) values
  ('86000000-0000-0000-0000-0000000000c1', '86000000-0000-0000-0000-00000000000a', 'tiktok', 'op_acc_a', 'brand_a'),
  ('86000000-0000-0000-0000-0000000000c2', '86000000-0000-0000-0000-00000000000b', 'instagram', 'op_acc_b', 'brand_b');
insert into public.social_automation_policies (social_account_id, company_id, max_posts_per_day, min_minutes_between_posts) values
  ('86000000-0000-0000-0000-0000000000c1', '86000000-0000-0000-0000-00000000000a', 1, 0);
insert into public.social_provider_credentials (company_id, provider, access_ciphertext, access_iv) values
  ('86000000-0000-0000-0000-00000000000a', 'ugcdrop', 'cipher', 'iv');

-- p1 approved, p2 approved (same account/day), p3 needs approval, p4 company B
insert into public.social_posts (id, company_id, social_account_id, platform, status, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, approval_required, approved_at, approved_payload_hash, idempotency_key) values
  ('86000000-0000-0000-0000-0000000000d1', '86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'approved', 'ugc1', 'https://cdn.test/1.mp4', 'video/mp4', 'one', 'social-caption@1', 'claude-sonnet-5-5', 'h1', true, now(), 'h1', 'k1'),
  ('86000000-0000-0000-0000-0000000000d2', '86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'approved', 'ugc2', 'https://cdn.test/2.mp4', 'video/mp4', 'two', 'social-caption@1', 'claude-sonnet-5-5', 'h2', false, now(), 'h2', 'k2'),
  ('86000000-0000-0000-0000-0000000000d3', '86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'approved', 'ugc3', 'https://cdn.test/3.mp4', 'video/mp4', 'three', 'social-caption@1', 'claude-sonnet-5-5', 'h3', true, null, null, 'k3'),
  ('86000000-0000-0000-0000-0000000000d4', '86000000-0000-0000-0000-00000000000b', '86000000-0000-0000-0000-0000000000c2', 'instagram', 'approved', 'ugc4', 'https://cdn.test/4.mp4', 'video/mp4', 'four', 'social-caption@1', 'claude-sonnet-5-5', 'h4', false, now(), 'h4', 'k4');

-- ---- schema guards (as table owner) ------------------------------------------------
select throws_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c2', 'instagram', 'x', 'https://cdn.test/x.mp4', 'video/mp4', 'x', 'social-caption@1', 'claude-sonnet-5-5', 'hx', 'kx')$$,
  '23503', null, 'a post cannot point at another tenant''s account');
select throws_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'x', 'https://cdn.test/x.mp4', 'video/mp4', 'x', 'social-caption@1', 'claude-sonnet-5-5', 'hx', 'k1')$$,
  '23505', null, 'idempotency_key is unique per company');
select throws_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'x', 'https://cdn.test/x.mp4', 'video/mp4', 'x', 'social-caption@1', 'gpt-4o', 'hx', 'k-gpt')$$,
  '23514', null, 'only Claude models can be recorded for social posts');
select throws_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'x', 'http://cdn.test/x.mp4', 'video/mp4', 'x', 'social-caption@1', 'claude-sonnet-5-5', 'hx', 'k-http')$$,
  '23514', null, 'media must be https');

-- ---- privileges ---------------------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'public.social_claim_post_for_publish(uuid, uuid)', 'EXECUTE'), 'authenticated cannot call the publish claim');
select ok(not has_function_privilege('anon', 'public.social_claim_post_for_publish(uuid, uuid)', 'EXECUTE'), 'anon cannot call the publish claim');

-- ---- RLS as owner of company A ----------------------------------------------------------
select set_config('request.jwt.claim.sub', '86000000-0000-0000-0000-0000000000a1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is((select count(*)::int from public.social_accounts), 1, 'A sees only its own social account');
select is((select count(*)::int from public.social_posts where company_id = '86000000-0000-0000-0000-00000000000b'), 0, 'A cannot read B''s posts');
select throws_ok($$select * from public.social_provider_credentials$$, '42501', null, 'clients cannot read encrypted credentials at all');
select throws_ok($$select * from public.social_openpost_workspaces$$, '42501', null, 'clients cannot read the OpenPost mapping');
select throws_ok(
  $$insert into public.social_posts (company_id, social_account_id, platform, source_asset_id, media_url, media_mime, caption, prompt_version, model, payload_hash, idempotency_key)
    values ('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000c1', 'tiktok', 'x', 'https://cdn.test/x.mp4', 'video/mp4', 'x', 'social-caption@1', 'claude-sonnet-5-5', 'hx', 'k-client')$$,
  '42501', null, 'clients cannot write posts directly (edge functions only)');
select lives_ok($$insert into public.social_brand_sources (company_id, title, body) values ('86000000-0000-0000-0000-00000000000a', 'Pris', '499 kr./md.')$$, 'owner can add brand sources');
reset role;

-- ---- RLS as employee of company B -------------------------------------------------------
select set_config('request.jwt.claim.sub', '86000000-0000-0000-0000-0000000000b1', true);
set local role authenticated;
select is((select count(*)::int from public.social_brand_sources), 0, 'B cannot see A''s brand sources');
select throws_ok($$insert into public.social_brand_sources (company_id, title, body) values ('86000000-0000-0000-0000-00000000000b', 'x', 'y')$$, '42501', null, 'employees cannot add brand sources');
reset role;

-- ---- publish claim (service role) -------------------------------------------------------
set local role service_role;
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000b', '86000000-0000-0000-0000-0000000000d1') ->> 'code', 'not_found', 'claim is scoped by company: B cannot claim A''s post');
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000d1') ->> 'ok', 'true', 'approved post is claimed');
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000d1') ->> 'code', 'in_progress', 'the same post cannot be claimed twice');
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000d2') ->> 'code', 'daily_limit', 'max posts per day is enforced');
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000d3') ->> 'code', 'first_publish_needs_approval', 'unapproved post is refused');
insert into public.social_settings (company_id, emergency_stop) values ('86000000-0000-0000-0000-00000000000b', true);
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000b', '86000000-0000-0000-0000-0000000000d4') ->> 'code', 'emergency_stop', 'emergency stop blocks publishing');
delete from public.social_settings where company_id = '86000000-0000-0000-0000-00000000000b';
select is(public.social_claim_post_for_publish('86000000-0000-0000-0000-00000000000b', '86000000-0000-0000-0000-0000000000d4') ->> 'code', 'first_publish_needs_approval', 'an AUTO approval is not used once the account is not in AUTO');
select is((select status from public.social_posts where id = '86000000-0000-0000-0000-0000000000d4'), 'awaiting_approval', 'the post goes back to a person');
reset role;

-- ---- approval is bound to the payload ---------------------------------------------------
update public.social_posts set payload_hash = 'h2-edited' where id = '86000000-0000-0000-0000-0000000000d2';
select is((select status from public.social_posts where id = '86000000-0000-0000-0000-0000000000d2'), 'awaiting_approval', 'editing the payload revokes approval');
select ok((select approved_at is null from public.social_posts where id = '86000000-0000-0000-0000-0000000000d2'), 'approved_at cleared on payload change');

select * from finish();
rollback;
