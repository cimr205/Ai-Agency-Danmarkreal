-- AI quotes: only approved offers with a price, never below the floor,
-- discount bounded by the owner's permission, price edits need re-approval.
begin;
select plan(9);

insert into public.companies(id, name) values ('8b000000-0000-0000-0000-0000000000a1', 'AI quote tenant');
insert into auth.users(id, email) values ('8b000000-0000-0000-0000-0000000000a2', 'aiquote-owner@test.local');
update public.profiles set company_id = '8b000000-0000-0000-0000-0000000000a1' where user_id = '8b000000-0000-0000-0000-0000000000a2';
delete from public.user_roles where user_id = '8b000000-0000-0000-0000-0000000000a2';
insert into public.user_roles(user_id, role, company_id) values ('8b000000-0000-0000-0000-0000000000a2', 'owner', '8b000000-0000-0000-0000-0000000000a1');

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

select pg_temp.act_as('8b000000-0000-0000-0000-0000000000a2');
set local role authenticated;
insert into public.tenant_offers(id, company_id, name, description, status, unit_price, min_unit_price, price_unit)
values ('8b000000-0000-0000-0000-0000000000f1', '8b000000-0000-0000-0000-0000000000a1', 'Tagrens', 'Rens af tag', 'approved', 10000, 8500, 'stk'),
       ('8b000000-0000-0000-0000-0000000000f2', '8b000000-0000-0000-0000-0000000000a1', 'Udkast', 'Ikke godkendt', 'draft', 5000, null, 'stk');
select lives_ok($$select public.grant_ai_action_policy('quote.create', 'Tilbud på tagrens', array['8b000000-0000-0000-0000-0000000000f1'], null, null, 5, 10)$$,
  'the owner allows AI quotes on one offer with at most 10 % discount');

reset role;
select pg_temp.act_as_service();
set local role service_role;

select is(public.ai_create_quote('8b000000-0000-0000-0000-0000000000a1', '8b000000-0000-0000-0000-0000000000a2',
  '8b000000-0000-0000-0000-0000000000f1', 2, 10) ->> 'total', '22500.00', 'price, discount and VAT come from the approved offer');
select is((select status from public.quotes where company_id = '8b000000-0000-0000-0000-0000000000a1' limit 1), 'draft',
  'an AI quote is a draft until it is sent');
select throws_ok($$select public.ai_create_quote('8b000000-0000-0000-0000-0000000000a1', '8b000000-0000-0000-0000-0000000000a2',
  '8b000000-0000-0000-0000-0000000000f1', 1, 20)$$, '55000', null, 'a discount below the floor price is refused');
select throws_ok($$select public.ai_create_quote('8b000000-0000-0000-0000-0000000000a1', '8b000000-0000-0000-0000-0000000000a2',
  '8b000000-0000-0000-0000-0000000000f2', 1, 0)$$, '55000', null, 'an offer that is not approved cannot be quoted');
select is(public.evaluate_ai_action_policy('8b000000-0000-0000-0000-0000000000a1', 'quote.create',
  '{"offer_id":"8b000000-0000-0000-0000-0000000000f1","quantity":1,"discount_pct":12}') ->> 'reason',
  'discount_over_limit', 'a discount above the permission goes to the owner');
select is(public.evaluate_ai_action_policy('8b000000-0000-0000-0000-0000000000a1', 'quote.create',
  '{"offer_id":"8b000000-0000-0000-0000-0000000000f2","quantity":1}') ->> 'reason',
  'resource_not_allowed', 'an offer outside the permission goes to the owner');
select is(public.evaluate_ai_action_policy('8b000000-0000-0000-0000-0000000000a1', 'quote.create',
  '{"offer_id":"8b000000-0000-0000-0000-0000000000f1","quantity":1,"discount_pct":5}') ->> 'decision',
  'allow', 'a quote inside the permission is allowed');

reset role;
select pg_temp.act_as('8b000000-0000-0000-0000-0000000000a2');
set local role authenticated;
update public.tenant_offers set unit_price = 9000 where id = '8b000000-0000-0000-0000-0000000000f1';
select is((select status from public.tenant_offers where id = '8b000000-0000-0000-0000-0000000000f1'), 'draft',
  'changing the price sends the offer back for approval');

select * from finish();
rollback;
