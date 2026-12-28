-- Paid growth guard: no increase on stale data or in big jumps, owner limits
-- hold, proposals come from evidence and are never duplicated or executed.
begin;
select plan(12);

insert into public.companies(id, name) values
  ('ad000000-0000-0000-0000-0000000000a1', 'Ads tenant A'),
  ('ad000000-0000-0000-0000-0000000000b1', 'Ads tenant B');
insert into auth.users(id, email) values
  ('ad000000-0000-0000-0000-0000000000a2', 'ads-owner-a@test.local'),
  ('ad000000-0000-0000-0000-0000000000b2', 'ads-owner-b@test.local');
update public.profiles set company_id = 'ad000000-0000-0000-0000-0000000000a1' where user_id = 'ad000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = 'ad000000-0000-0000-0000-0000000000b1' where user_id = 'ad000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('ad000000-0000-0000-0000-0000000000a2', 'ad000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('ad000000-0000-0000-0000-0000000000a2', 'owner', 'ad000000-0000-0000-0000-0000000000a1'),
  ('ad000000-0000-0000-0000-0000000000b2', 'owner', 'ad000000-0000-0000-0000-0000000000b1');

insert into public.meta_connections(id, company_id, status, access_token)
values ('ad000000-0000-0000-0000-0000000000c1', 'ad000000-0000-0000-0000-0000000000a1', 'connected', null);
insert into public.meta_ad_accounts(id, company_id, meta_connection_id, account_id, currency)
values ('ad000000-0000-0000-0000-0000000000d1', 'ad000000-0000-0000-0000-0000000000a1', 'ad000000-0000-0000-0000-0000000000c1', 'act_1', 'DKK');
insert into public.meta_campaigns(company_id, ad_account_id, meta_campaign_id, name, status, effective_status, daily_budget) values
  ('ad000000-0000-0000-0000-0000000000a1', 'ad000000-0000-0000-0000-0000000000d1', 'c-lose', 'Taber', 'ACTIVE', 'ACTIVE', 200),
  ('ad000000-0000-0000-0000-0000000000a1', 'ad000000-0000-0000-0000-0000000000d1', 'c-win', 'Vinder', 'ACTIVE', 'ACTIVE', 300),
  ('ad000000-0000-0000-0000-0000000000a1', 'ad000000-0000-0000-0000-0000000000d1', 'c-stale', 'Gammel', 'ACTIVE', 'ACTIVE', 100);
insert into public.meta_daily_insights(company_id, ad_account_id, insight_date, level, external_object_id, campaign_id, spend, conversions, synced_at)
select 'ad000000-0000-0000-0000-0000000000a1', 'ad000000-0000-0000-0000-0000000000d1', current_date - d, 'ad', 'ad-' || c, c, s, v, t
  from (values ('c-lose', 100::numeric, 0::numeric, now()), ('c-win', 150, 3, now()), ('c-stale', 50, 1, now() - interval '3 days')) x(c, s, v, t),
       generate_series(1, 4) d;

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

select pg_temp.act_as_service();
set local role service_role;
select is(public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-stale', 120) ->> 'reason', 'stale_spend',
  'no increase on spend data older than a day');
select is(public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-win', 500) ->> 'reason', 'step_too_large',
  'no jump above +50 % in one change');
select is(public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-win', 360) ->> 'allowed', 'false',
  'without an owner rule an increase is not allowed');

reset role;
select pg_temp.act_as('ad000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select lives_ok($$ select public.grant_ai_action_policy('ads.budget.change', 'Skaler vindere', '{}', 400, 'DKK', 5) $$, 'owner grants a bounded budget rule');
select throws_ok($$ select public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-win', 360) $$, '42501', null,
  'a browser session cannot call the guard');
select is((select count(*)::int from public.my_ads_performance(7)), 3, 'owner sees own campaign performance');

reset role;
select pg_temp.act_as_service();
set local role service_role;
select is(public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-win', 360) ->> 'allowed', 'true',
  'within the owner rule and with fresh data the increase passes');
select is(public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-win', 420) ->> 'allowed', 'false',
  'above the owner maximum it does not');

-- Meta allows at most 4 budget changes per hour: a fifth is refused here, before Meta.
insert into public.autopilot_actions(company_id, user_id, action_id, idempotency_key, action_type, category, headline, status,
  execution_function, execution_payload, payload, connector, last_attempt_at)
select 'ad000000-0000-0000-0000-0000000000a1', 'ad000000-0000-0000-0000-0000000000a2', 'qa-bc-' || g, 'qa-bc-' || g, 'ads.budget.change', 'marketing',
  'Budget', 'completed', 'ads.budget.change', '{"campaign_id":"c-win"}', '{"campaign_id":"c-win"}', 'meta', now() - (g || ' minutes')::interval
from generate_series(1, 4) g;
select is(public.ads_budget_guard('ad000000-0000-0000-0000-0000000000a1', 'c-win', 360) ->> 'reason', 'meta_change_rate',
  'a fifth budget change within the hour is refused (Meta allows four)');
delete from public.autopilot_actions where action_id like 'qa-bc-%';

create temp table proposals on commit drop as select public.propose_ads_optimizations('ad000000-0000-0000-0000-0000000000a1') as r;
grant select on proposals to service_role;
select is((select (r ->> 'proposed')::int from proposals), 2, 'one pause for the loser, one raise for the winner');
select is((select count(*)::int from public.autopilot_actions where company_id = 'ad000000-0000-0000-0000-0000000000a1'
            and suggested_by = 'ads-optimizer' and status = 'proposed'), 2, 'proposals wait as proposals, nothing is executed');

reset role;
select pg_temp.act_as('ad000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.my_ads_performance(7)), 0, 'tenant B sees none of A''s campaigns');

select * from finish();
rollback;
