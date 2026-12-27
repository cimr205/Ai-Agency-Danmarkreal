-- Outreach compliance: no cold marketing email, replies to inquiries are
-- service, consent and soft opt-in, stop replies suppress, advertising
-- protection, tenant isolation.
begin;
select plan(12);

insert into public.companies(id, name) values
  ('89000000-0000-0000-0000-0000000000a1', 'Outreach tenant A'),
  ('89000000-0000-0000-0000-0000000000b1', 'Outreach tenant B');
insert into auth.users(id, email) values
  ('89000000-0000-0000-0000-0000000000a2', 'outreach-owner-a@test.local'),
  ('89000000-0000-0000-0000-0000000000b2', 'outreach-admin-b@test.local');
update public.profiles set company_id = '89000000-0000-0000-0000-0000000000a1' where user_id = '89000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '89000000-0000-0000-0000-0000000000b1' where user_id = '89000000-0000-0000-0000-0000000000b2';
insert into public.customers(id, company_id, name, email, record_type, tags) values
  ('89000000-0000-0000-0000-0000000000c1', '89000000-0000-0000-0000-0000000000a1', 'Kold Lead', 'kold@lead.dk', 'lead', '{}'),
  ('89000000-0000-0000-0000-0000000000c2', '89000000-0000-0000-0000-0000000000a1', 'Kunde', 'kunde@firma.dk', 'customer', '{}'),
  ('89000000-0000-0000-0000-0000000000c3', '89000000-0000-0000-0000-0000000000a1', 'Beskyttet', 'b@firma.dk', 'lead', '{reklamebeskyttet}');
insert into public.email_accounts(id, user_id, company_id, email_address, access_token) values
  ('89000000-0000-0000-0000-0000000000e1', '89000000-0000-0000-0000-0000000000a2', '89000000-0000-0000-0000-0000000000a1', 'info@firma.dk', 'fixture');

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

select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'marketing') ->> 'reason',
  'no_marketing_consent', 'a researched lead cannot get a cold marketing email');
select ok((public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'marketing') -> 'alternatives') ? 'phone_call_to_business',
  'the refusal names lawful alternatives');
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'service') ->> 'reason',
  'no_contact_basis', 'calling it service does not help without an inquiry');
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'phone', 'kold@lead.dk', 'marketing') ->> 'allowed',
  'true', 'a business phone call is allowed');
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'phone', 'b@firma.dk', 'marketing') ->> 'reason',
  'advertising_protected', 'advertising protection blocks marketing calls');
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kunde@firma.dk', 'marketing') ->> 'reason',
  'existing_customer_soft_opt_in', 'an existing customer may get offers on similar products with an opt-out');

-- An inbound email gives a service basis for that sender only.
insert into public.emails(email_account_id, user_id, gmail_id, company_id, direction, from_address, subject, body_text, received_at)
values ('89000000-0000-0000-0000-0000000000e1', '89000000-0000-0000-0000-0000000000a2', 'g-' || gen_random_uuid(), '89000000-0000-0000-0000-0000000000a1', 'inbound', 'Kold@Lead.dk', 'Spørgsmål', 'Hvad koster en tagrenovering?', now());
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'service') ->> 'reason',
  'basis_inbound_inquiry', 'after their inquiry we may answer them');
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'marketing') ->> 'allowed',
  'false', 'an inquiry is not marketing consent');

-- Recorded consent allows marketing, with an opt-out.
select public.record_contact_basis('89000000-0000-0000-0000-0000000000a1', 'kold@lead.dk', 'email', 'marketing_consent',
  '{"source":"form","version":"v1"}');
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'marketing') ->> 'requires_opt_out',
  'true', 'consented marketing still carries an opt-out');

-- A stop reply ends everything, including service mails.
insert into public.emails(email_account_id, user_id, gmail_id, company_id, direction, from_address, subject, body_text, received_at)
values ('89000000-0000-0000-0000-0000000000e1', '89000000-0000-0000-0000-0000000000a2', 'g-' || gen_random_uuid(), '89000000-0000-0000-0000-0000000000a1', 'inbound', 'kold@lead.dk', 'Re: Tilbud',
        E'STOP\n\nDen 22. dec. 2026 kl. 10.00 skrev Firma <info@firma.dk>:\n> Hej', now());
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'service') ->> 'reason',
  'suppressed_unsubscribe', 'a stop reply suppresses every email to that person');

-- Our own quoted opt-out line in a normal reply does not unsubscribe anyone.
insert into public.emails(email_account_id, user_id, gmail_id, company_id, direction, from_address, subject, body_text, received_at)
values ('89000000-0000-0000-0000-0000000000e1', '89000000-0000-0000-0000-0000000000a2', 'g-' || gen_random_uuid(), '89000000-0000-0000-0000-0000000000a1', 'inbound', 'kunde@firma.dk', 'Re: Tilbud',
        E'Ja tak, send tilbuddet\n\nDen 22. dec. 2026 kl. 10.00 skrev Firma <info@firma.dk>:\n> Ønsker du ikke flere mails, så svar STOP.', now());
select is(public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kunde@firma.dk', 'service') ->> 'allowed',
  'true', 'a quoted opt-out line is not read as a stop');

reset role;
select pg_temp.act_as('89000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select throws_ok(
  $$select public.check_outreach('89000000-0000-0000-0000-0000000000a1', 'email', 'kold@lead.dk', 'marketing')$$,
  '42501', null, 'another tenant cannot query tenant A''s contact rules');

select * from finish();
rollback;
