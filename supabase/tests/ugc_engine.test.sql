-- Video engine: consent, spend cap, queue, publication gates and tenant isolation.
begin;
select plan(32);

insert into auth.users (id, email) values
  ('88000000-0000-0000-0000-0000000000a1', 'eng-owner-a@test.local'),
  ('88000000-0000-0000-0000-0000000000a2', 'eng-employee-a@test.local'),
  ('88000000-0000-0000-0000-0000000000b1', 'eng-owner-b@test.local'),
  ('88000000-0000-0000-0000-0000000000f1', 'eng-platform@test.local');
insert into public.companies (id, name) values
  ('88000000-0000-0000-0000-00000000000a', 'Eng A'),
  ('88000000-0000-0000-0000-00000000000b', 'Eng B');
update public.profiles set company_id = '88000000-0000-0000-0000-00000000000a' where user_id in
  ('88000000-0000-0000-0000-0000000000a1','88000000-0000-0000-0000-0000000000a2','88000000-0000-0000-0000-0000000000f1');
update public.profiles set company_id = '88000000-0000-0000-0000-00000000000b' where user_id = '88000000-0000-0000-0000-0000000000b1';
insert into public.user_roles (user_id, role, company_id) values
  ('88000000-0000-0000-0000-0000000000a1', 'owner', '88000000-0000-0000-0000-00000000000a'),
  ('88000000-0000-0000-0000-0000000000a2', 'employee', '88000000-0000-0000-0000-00000000000a'),
  ('88000000-0000-0000-0000-0000000000b1', 'owner', '88000000-0000-0000-0000-00000000000b'),
  ('88000000-0000-0000-0000-0000000000f1', 'system_admin', '88000000-0000-0000-0000-00000000000a');
insert into storage.objects (bucket_id, name) values
  ('ugc', '88000000-0000-0000-0000-00000000000a/uploads/88000000-0000-0000-0000-0000000000a2/me.jpg');
insert into public.ugc_plans (company_id) values ('88000000-0000-0000-0000-00000000000a');
insert into public.ugc_items (id, company_id, slot_at, scheduled_for, script, status, approved_at) values
  ('88000000-0000-0000-0000-0000000000c1', '88000000-0000-0000-0000-00000000000a', now() + interval '1 day', now() + interval '1 day', 'Hej', 'approved', now()),
  ('88000000-0000-0000-0000-0000000000c2', '88000000-0000-0000-0000-00000000000a', now() + interval '2 day', now() + interval '2 day', 'Hej', 'approved', now());

select ok(not has_table_privilege('authenticated', 'public.ugc_instagram', 'SELECT'), 'browsers cannot read the Instagram token');
select ok(not has_function_privilege('authenticated', 'public.ugc_reserve_spend(uuid, integer, text)', 'EXECUTE'), 'browsers cannot book spend');
select ok(not has_function_privilege('authenticated', 'public.ugc_queue_render(uuid, uuid, integer, uuid, text, integer, integer)', 'EXECUTE'), 'browsers cannot queue renders directly');
select ok(not has_function_privilege('authenticated', 'public.ugc_create_publication(uuid, uuid, text, uuid)', 'EXECUTE'), 'browsers cannot create posts without the role check');

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;
select throws_ok($$select public.ugc_add_own_presenter('Chef', '88000000-0000-0000-0000-00000000000a/uploads/88000000-0000-0000-0000-0000000000a2/me.jpg', 'ja')$$, 'P0001', 'ugc_file_missing', 'nobody can register a picture someone else uploaded');
select throws_ok($$select public.ugc_set_budget(100000)$$, '42501', null, 'a company owner cannot raise the platform''s spending');

select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000a2', true);
select throws_ok($$select public.ugc_add_own_presenter('Mig', '88000000-0000-0000-0000-00000000000a/uploads/88000000-0000-0000-0000-0000000000a2/me.jpg', ' ')$$, 'P0001', 'ugc_consent_missing', 'no face without consent');
select lives_ok($$select public.ugc_add_own_presenter('Mig', '88000000-0000-0000-0000-00000000000a/uploads/88000000-0000-0000-0000-0000000000a2/me.jpg', 'Det er mig')$$, 'a person registers their own face');
select throws_ok($$select public.ugc_set_options(true, '')$$, '42501', null, 'an employee cannot switch on automatic posting');
select throws_ok($$select public.ugc_set_item_voice('88000000-0000-0000-0000-0000000000c2', 1, '88000000-0000-0000-0000-00000000000a/uploads/88000000-0000-0000-0000-0000000000a2/me.jpg', '')$$, 'P0001', 'ugc_consent_missing', 'no voice without consent');
reset role;
insert into public.ugc_presenters (id, company_id, name, portrait_path, source) values ('88000000-0000-0000-0000-0000000000d9', '88000000-0000-0000-0000-00000000000a', 'AI', 'x', 'generated');
set local role authenticated;
select throws_ok($$select public.ugc_revoke_presenter('88000000-0000-0000-0000-0000000000d9')$$, '42501', null, 'an employee cannot remove the company''s AI person');
reset role;
delete from public.ugc_presenters where id = '88000000-0000-0000-0000-0000000000d9';
reset role;

-- money: nothing without a cap
set local role service_role;
select throws_ok($$select public.ugc_queue_render('88000000-0000-0000-0000-00000000000a', '88000000-0000-0000-0000-0000000000c1', 1, (select id from public.ugc_presenters), 'm', 15, 100)$$, 'P0001', 'ugc_over_budget', 'the default cap of zero renders nothing');
reset role;
select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000f1', true);
set local role authenticated;
select lives_ok($$select public.ugc_set_budget(150)$$, 'the platform operator sets a cap');
reset role;
set local role service_role;
select lives_ok($$select public.ugc_queue_render('88000000-0000-0000-0000-00000000000a', '88000000-0000-0000-0000-0000000000c1', 1, (select id from public.ugc_presenters), 'm', 15, 100)$$, 'a render fits the cap');
select throws_ok($$select public.ugc_queue_render('88000000-0000-0000-0000-00000000000a', '88000000-0000-0000-0000-0000000000c1', 1, (select id from public.ugc_presenters), 'm', 15, 10)$$, 'P0001', 'ugc_already_queued', 'the same video is not ordered twice');
select throws_ok($$select public.ugc_queue_render('88000000-0000-0000-0000-00000000000a', '88000000-0000-0000-0000-0000000000c2', 1, (select id from public.ugc_presenters), 'm', 15, 100)$$, 'P0001', 'ugc_over_budget', 'the cap counts what is already booked');
select is((select count(*)::int from public.ugc_claim_renders(10)), 1, 'a queued job is claimed');
select is((select count(*)::int from public.ugc_claim_renders(10)), 0, 'and only once');
select throws_ok($$select public.ugc_create_publication('88000000-0000-0000-0000-00000000000a', (select id from public.ugc_render_jobs), 'x', null)$$, 'P0001', 'ugc_video_not_ready', 'an unfinished video cannot be posted');
update public.ugc_render_jobs set status = 'done', output_path = 'x';
insert into public.ugc_instagram (company_id, ig_user_id, token_ciphertext, token_iv, token_key_version, expires_at)
  values ('88000000-0000-0000-0000-00000000000a', '1', 'c', 'i', 1, now() + interval '30 days');
reset role;

select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000b1', true);
set local role authenticated;
select throws_ok($$select public.ugc_approve_video('88000000-0000-0000-0000-0000000000ff', 'x')$$, 'P0001', 'ugc_video_not_ready', 'B cannot release a video outside its company');
select is((select count(*)::int from public.ugc_render_jobs) + (select count(*)::int from public.ugc_presenters), 0, 'B sees none of A''s videos or faces');

select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000a1', true);
select lives_ok($$select public.ugc_approve_video((select id from public.ugc_render_jobs), 'Se med')$$, 'the owner releases the video');
reset role;
create temp table first_release as select revision from public.ugc_publications;
set local role authenticated;
select public.ugc_approve_video((select id from public.ugc_render_jobs), 'Ny billedtekst');
reset role;
select isnt((select revision from public.ugc_publications), (select revision from first_release), 'a new release outdates what a worker already holds');
reset role;

set local role service_role;
select is((select count(*)::int from public.ugc_claim_publications(10)), 0, 'a post a day ahead is not touched');
update public.ugc_publications set scheduled_for = now() - interval '1 minute';
insert into public.social_settings (company_id, emergency_stop) values ('88000000-0000-0000-0000-00000000000a', true);
select is((select count(*)::int from public.ugc_claim_publications(10)), 0, 'emergency stop holds due posts');
update public.social_settings set emergency_stop = false;
select is((select count(*)::int from public.ugc_claim_publications(10)), 1, 'a due post is claimed');
reset role;

select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000a2', true);
set local role authenticated;
select lives_ok($$select public.ugc_set_item_voice('88000000-0000-0000-0000-0000000000c2', 1, '88000000-0000-0000-0000-00000000000a/uploads/88000000-0000-0000-0000-0000000000a2/me.jpg', 'min stemme')$$, 'a person adds their own recording');
reset role;
select is((select status from public.ugc_items where id = '88000000-0000-0000-0000-0000000000c2'), 'scripted', 'a new recording needs a new approval');
set local role authenticated;
select public.ugc_update_item('88000000-0000-0000-0000-0000000000c2', 2, '', 'Anden tekst', now() + interval '2 day');
select is((select voice_path from public.ugc_items where id = '88000000-0000-0000-0000-0000000000c2'), null, 'a new text drops the old recording');
reset role;

-- changing the text withdraws the scheduled post
select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;
select lives_ok($$select public.ugc_update_item('88000000-0000-0000-0000-0000000000c1', 1, 'x', 'Ny tekst', now() + interval '1 day')$$, 'the text is changed');
select is((select status from public.ugc_publications), 'cancelled', 'the old video is no longer scheduled');

select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-0000000000a2', true);
select lives_ok($$select public.ugc_revoke_presenter((select id from public.ugc_presenters))$$, 'the person withdraws their own face');
reset role;

select * from finish();
rollback;
