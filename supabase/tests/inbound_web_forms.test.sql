-- Website form intake: tenant from the form key + origin, spam and rate
-- limits, consent required, dedupe on email only, idempotent replays.
begin;
select plan(13);

insert into public.companies(id, name) values
  ('87000000-0000-0000-0000-0000000000a1', 'Form tenant A'),
  ('87000000-0000-0000-0000-0000000000b1', 'Form tenant B');
insert into auth.users(id, email) values
  ('87000000-0000-0000-0000-0000000000a2', 'form-owner-a@test.local'),
  ('87000000-0000-0000-0000-0000000000b2', 'form-admin-b@test.local');
update public.profiles set company_id = '87000000-0000-0000-0000-0000000000a1' where user_id = '87000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '87000000-0000-0000-0000-0000000000b1' where user_id = '87000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('87000000-0000-0000-0000-0000000000a2', '87000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('87000000-0000-0000-0000-0000000000a2', 'owner', '87000000-0000-0000-0000-0000000000a1'),
  ('87000000-0000-0000-0000-0000000000b2', 'company_admin', '87000000-0000-0000-0000-0000000000b1');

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

select pg_temp.act_as('87000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select throws_ok(
  $$select public.create_inbound_form('Kontakt', array['http://firma.dk'], 'v1', 'Vi kontakter dig om din henvendelse.')$$,
  '22023', null, 'a form needs an https origin');
create temporary table f as
  select id, public_key from public.create_inbound_form('Kontakt', array['https://Firma.dk/'], 'v1', 'Vi kontakter dig om din henvendelse.');
grant select on f to service_role, authenticated;
select is((select allowed_origins from public.inbound_forms where id = (select id from f)), array['https://firma.dk'],
  'origins are normalised');

reset role;
select pg_temp.act_as_service();
set local role service_role;

select is(public.ingest_web_form_submission('frm_doesnotexistdoesnotexist000', 'https://firma.dk', 'ip1', 'sub-00000001',
  '{"name":"A","email":"a@kunde.dk"}', '{"contact":true}') ->> 'status', 'unknown_form', 'an unknown key is refused');
select is(public.ingest_web_form_submission((select public_key from f), 'https://evil.dk', 'ip1', 'sub-00000001',
  '{"name":"A","email":"a@kunde.dk"}', '{"contact":true}') ->> 'status', 'origin_not_allowed', 'another website cannot use the key');
select is(public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip1', 'sub-00000002',
  '{"name":"A","email":"a@kunde.dk"}', '{"contact":true}', 'http://spam') ->> 'status', 'rejected_spam', 'the honeypot catches bots');
select is(public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip1', 'sub-00000003',
  '{"name":"A","email":"a@kunde.dk"}', '{"contact":false}', null, 5000) ->> 'reason', 'contact_consent_missing',
  'without consent to be contacted nothing is created');

create temporary table r as
  select public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip2', 'sub-00000004',
    '{"name":"Anne","email":" Anne@Kunde.dk ","message":"Badeværelse","company_id":"87000000-0000-0000-0000-0000000000b1"}',
    '{"contact":true}', null, 5000) as res;
grant select on r to service_role;
select is((select res ->> 'status' from r), 'accepted', 'a valid submission is accepted');
select is(
  (select row(c.company_id, c.record_type, c.acquisition_source, c.normalized_email)::text
     from public.customers c where c.id = (select (res ->> 'customer_id')::uuid from r)),
  row('87000000-0000-0000-0000-0000000000a1'::uuid, 'lead', 'website_form', 'anne@kunde.dk')::text,
  'the lead lands in the form owner''s CRM, whatever company_id the body claims');
select is(
  public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip2', 'sub-00000004',
    '{"name":"Anne","email":"anne@kunde.dk"}', '{"contact":true}', null, 5000) ->> 'duplicate',
  'true', 'a replayed submission returns the stored outcome');
select is(
  public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip3', 'sub-00000005',
    '{"name":"Anne B","email":"anne@kunde.dk"}', '{"contact":true}', null, 5000) ->> 'customer_id',
  (select res ->> 'customer_id' from r), 'the same email is the same lead');
select is(
  (select count(*)::int from public.workspace_events where company_id = '87000000-0000-0000-0000-0000000000a1' and type = 'lead.inbound'),
  2, 'one durable event per accepted submission');

-- Rate limit: 5 per IP per 10 minutes.
select public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip9', 'rate-0000000' || g,
  jsonb_build_object('name', 'R', 'email', 'r' || g || '@kunde.dk'), '{"contact":true}', null, 5000)
from generate_series(1, 5) g;
select is(public.ingest_web_form_submission((select public_key from f), 'https://firma.dk', 'ip9', 'rate-00000099',
  '{"name":"R","email":"r99@kunde.dk"}', '{"contact":true}', null, 5000) ->> 'status', 'rate_limited', 'a flood from one IP is limited');

reset role;
select pg_temp.act_as('87000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.inbound_submissions), 0, 'tenant B sees none of tenant A''s submissions');

select * from finish();
rollback;
