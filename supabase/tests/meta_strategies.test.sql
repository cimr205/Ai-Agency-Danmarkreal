-- Ad strategies: only owners decide, ceilings hold at the moment of sending.
begin;
select plan(19);

insert into public.companies(id, name) values
  ('5a000000-0000-0000-0000-00000000000a', 'Strat A'), ('5a000000-0000-0000-0000-00000000000b', 'Strat B');
insert into auth.users(id, email) values
  ('5a000000-0000-0000-0000-0000000000a1', 'strat-owner@test.local'),
  ('5a000000-0000-0000-0000-0000000000a2', 'strat-employee@test.local'),
  ('5a000000-0000-0000-0000-0000000000b1', 'strat-other@test.local');
update public.profiles set company_id = '5a000000-0000-0000-0000-00000000000a'
  where user_id in ('5a000000-0000-0000-0000-0000000000a1', '5a000000-0000-0000-0000-0000000000a2');
update public.profiles set company_id = '5a000000-0000-0000-0000-00000000000b' where user_id = '5a000000-0000-0000-0000-0000000000b1';
delete from public.user_roles where user_id::text like '5a000000-%';
insert into public.user_roles(user_id, role, company_id) values
  ('5a000000-0000-0000-0000-0000000000a1', 'owner', '5a000000-0000-0000-0000-00000000000a'),
  ('5a000000-0000-0000-0000-0000000000a2', 'employee', '5a000000-0000-0000-0000-00000000000a'),
  ('5a000000-0000-0000-0000-0000000000b1', 'owner', '5a000000-0000-0000-0000-00000000000b');
insert into public.meta_connections(id, company_id, status, access_token, sync_status, full_sync_at)
  values ('5a000000-0000-0000-0000-0000000000c1', '5a000000-0000-0000-0000-00000000000a', 'connected', null, 'completed', now());
insert into public.meta_ad_accounts(id, company_id, meta_connection_id, account_id, currency)
  values ('5a000000-0000-0000-0000-0000000000d1', '5a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-0000000000c1', 'act_9', 'DKK');
insert into public.meta_campaigns(company_id, ad_account_id, meta_campaign_id, name, status, effective_status, daily_budget) values
  ('5a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-0000000000d1', 'm1', 'Et', 'ACTIVE', 'ACTIVE', 200),
  ('5a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-0000000000d1', 'm2', 'To', 'ACTIVE', 'ACTIVE', 100);

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-0000000000a2', true);
set local role authenticated;
select throws_ok($$select public.meta_strategy_save_settings(true, false, 1000, 30000, 50, false)$$, '42501', null, 'an employee cannot switch it on');

select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-0000000000a1', true);
select throws_ok($$select public.meta_strategy_save_settings(true, false, 0, 30000, 50, false)$$, 'P0001', 'ads_ceiling_missing', 'no start without a ceiling');
select throws_ok($$select public.meta_strategy_save_settings(true, true, 1000, 30000, 50, false)$$, 'P0001', 'ads_consent_missing', 'no automation without consent');
select lives_ok($$select public.meta_strategy_save_settings(true, false, 330, 300000, 50, false)$$, 'the owner sets ceilings');
select lives_ok($$select public.meta_strategy_save_config('m1', array['scale_winner'], 'lead', 100, true)$$, 'rules for one campaign');
select public.meta_strategy_save_config('m2', array['scale_winner','stop_loss'], 'lead', 100, true);
select ok(not has_function_privilege('authenticated', 'public.meta_strategy_claim(integer)', 'EXECUTE'), 'browsers cannot take changes to send');
reset role;

insert into public.meta_strategy_actions(company_id, config_id, meta_campaign_id, strategy, kind, old_budget, new_budget, window_end, rules_version)
select company_id, id, meta_campaign_id, 'scale_winner', 'budget',
       case meta_campaign_id when 'm1' then 200 else 100 end, case meta_campaign_id when 'm1' then 220 else 110 end, current_date - 4, version
  from public.meta_strategy_configs where company_id = '5a000000-0000-0000-0000-00000000000a';

set local role service_role;
select is((select count(*)::int from public.meta_strategy_claim(10)), 0, 'a proposal nobody approved is not sent');
reset role;

set local role authenticated;
select lives_ok($$select public.meta_strategy_decide((select id from public.meta_strategy_actions where meta_campaign_id = 'm1'), true)$$, 'the owner approves one');
select public.meta_strategy_decide((select id from public.meta_strategy_actions where meta_campaign_id = 'm2'), true);
reset role;

-- the older AI executor must not go around the ceilings
select set_config('request.jwt.claim.role', 'service_role', true);
select is(public.ads_budget_guard('5a000000-0000-0000-0000-00000000000a', 'm1', 210) ->> 'reason', 'managed_by_strategy', 'a campaign under rules is only raised through them');
select set_config('request.jwt.claim.role', 'authenticated', true);

update public.meta_strategy_settings set daily_ceiling = 325;
set local role service_role;
select is((select count(*)::int from public.meta_strategy_claim(10)), 1, 'only what fits under the daily ceiling is sent');
reset role;
select is((select count(*)::int from public.meta_strategy_actions where status = 'approved' and note = 'daily_ceiling'), 1, 'the other one says why it waits');

update public.meta_strategy_settings set daily_ceiling = 1000, monthly_ceiling = 1;
set local role service_role;
select is((select count(*)::int from public.meta_strategy_claim(10)), 0, 'the monthly ceiling holds');
reset role;

update public.meta_strategy_settings set monthly_ceiling = 3000000;
update public.meta_connections set full_sync_at = now() - interval '2 days';
set local role service_role;
select is((select count(*)::int from public.meta_strategy_claim(10)), 0, 'no increase on old numbers');
reset role;

-- the one being sent is stopped too, and recorded in one step
set local role service_role;
select is((select public.meta_strategy_may_send(id) from public.meta_strategy_actions where status = 'sending'), true, 'an approved change may be sent');
reset role;
set local role authenticated;
select lives_ok($$select public.meta_strategy_save_settings(false, false, 1000, 30000, 50, false)$$, 'stop everything');
reset role;
select is((select count(*)::int from public.meta_strategy_actions where status in ('proposed','approved')), 0, 'nothing waits after stop');
set local role service_role;
select is((select public.meta_strategy_may_send(id) from public.meta_strategy_actions where status = 'sending'), false, 'after stop nothing is written');
reset role;

select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-0000000000b1', true);
set local role authenticated;
select is((select count(*)::int from public.meta_strategy_actions), 0, 'B sees nothing of A');
select throws_ok($$select public.meta_strategy_save_config('m1', array['stop_loss'], 'lead', 1, true)$$, 'P0001', 'ads_campaign_unsupported', 'B cannot steer A''s campaign');
reset role;

select * from finish();
rollback;
