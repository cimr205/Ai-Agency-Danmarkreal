-- A delivery lease can only be renewed by its holder, and deleting a recipient
-- cancels their queued mail while keeping the unsubscribe link resolvable.
begin;
select plan(15);

insert into public.companies(id, name) values ('9a000000-0000-0000-0000-0000000000a1', 'Mail tenant');
insert into auth.users(id, email) values ('9a000000-0000-0000-0000-0000000000a2', 'mail-owner@test.local');
insert into public.bulk_email_campaigns(id, company_id, user_id, subject)
  values ('9a000000-0000-0000-0000-0000000000c1', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000a2', 'S');
insert into public.bulk_email_recipients(id, company_id, campaign_id, email)
  values ('9a000000-0000-0000-0000-0000000000d1', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000c1', 'kunde@test.local');
insert into public.email_campaign_jobs(id, company_id, campaign_id, created_by, idempotency_key)
  values ('9a000000-0000-0000-0000-0000000000e1', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000c1', '9a000000-0000-0000-0000-0000000000a2', 'k');
insert into public.email_delivery_jobs(id, company_id, campaign_job_id, campaign_id, recipient_id, recipient_email, status, lock_token)
  values ('9a000000-0000-0000-0000-0000000000f1', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000e1',
    '9a000000-0000-0000-0000-0000000000c1', '9a000000-0000-0000-0000-0000000000d1', 'kunde@test.local', 'processing', '9a000000-0000-0000-0000-000000000001');

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select is(public.renew_email_delivery_lease('9a000000-0000-0000-0000-0000000000f1', '9a000000-0000-0000-0000-000000000002'), false, 'another run cannot keep the lease');
select is(public.renew_email_delivery_lease('9a000000-0000-0000-0000-0000000000f1', '9a000000-0000-0000-0000-000000000001'), true, 'the holder renews it');
reset role;

delete from public.bulk_email_recipients where id = '9a000000-0000-0000-0000-0000000000d1';
select is((select status from public.email_delivery_jobs where id = '9a000000-0000-0000-0000-0000000000f1'), 'cancelled', 'queued mail to a deleted recipient is cancelled');
select is((select payload ->> 'deleted_recipient_id' from public.email_delivery_jobs where id = '9a000000-0000-0000-0000-0000000000f1'),
  '9a000000-0000-0000-0000-0000000000d1', 'the unsubscribe link can still be resolved');
select is((select status from public.email_campaign_jobs where id = '9a000000-0000-0000-0000-0000000000e1'), 'completed', 'the run does not hang');

-- A second run: pause, cancel and orphans.
insert into public.bulk_email_campaigns(id, company_id, user_id, subject)
  values ('9a000000-0000-0000-0000-0000000000c2', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000a2', 'T');
insert into public.bulk_email_recipients(id, company_id, campaign_id, email)
select ('9a000000-0000-0000-0000-00000000002' || n)::uuid, '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000c2', n || '@test.local'
  from generate_series(1, 3) n;
insert into public.email_campaign_jobs(id, company_id, campaign_id, created_by, idempotency_key, status)
  values ('9a000000-0000-0000-0000-0000000000e2', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000c2', '9a000000-0000-0000-0000-0000000000a2', 'k2', 'running');
insert into public.email_delivery_jobs(id, company_id, campaign_job_id, campaign_id, recipient_id, recipient_email, status, attempts, lock_token, lease_expires_at)
select ('9a000000-0000-0000-0000-00000000003' || n)::uuid, '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000e2',
       '9a000000-0000-0000-0000-0000000000c2', ('9a000000-0000-0000-0000-00000000002' || n)::uuid, n || '@test.local', 'processing', 1,
       ('9a000000-0000-0000-0000-00000000004' || n)::uuid, now() + interval '2 minutes'
  from generate_series(1, 3) n;
create or replace function pg_temp.d(_n integer) returns text language sql as $$
  select status || coalesce(' ' || lock_token::text, '') from public.email_delivery_jobs where id = ('9a000000-0000-0000-0000-00000000003' || _n)::uuid
$$;

update public.email_campaign_jobs set status = 'paused' where id = '9a000000-0000-0000-0000-0000000000e2';
select is(public.renew_email_delivery_lease('9a000000-0000-0000-0000-000000000031', '9a000000-0000-0000-0000-000000000041'), false, 'a paused run sends nothing more');
select is(pg_temp.d(1), 'queued', 'and the unsent delivery is handed back');

update public.email_campaign_jobs set status = 'running' where id = '9a000000-0000-0000-0000-0000000000e2';
select set_config('request.jwt.claims', '{"sub":"9a000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true),
       set_config('request.jwt.claim.sub', '9a000000-0000-0000-0000-0000000000a2', true);
update public.profiles set company_id = '9a000000-0000-0000-0000-0000000000a1' where user_id = '9a000000-0000-0000-0000-0000000000a2';
select public.control_email_campaign('9a000000-0000-0000-0000-0000000000e2', 'cancel');
select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true);
select is((select count(*)::int from public.email_delivery_jobs where campaign_job_id = '9a000000-0000-0000-0000-0000000000e2'
  and (status <> 'cancelled' or lease_expires_at is not null)), 0, 'cancelling ends the leases of mail in flight');
select is(public.renew_email_delivery_lease('9a000000-0000-0000-0000-000000000032', '9a000000-0000-0000-0000-000000000042'), false, 'a cancelled delivery cannot be renewed');
select is(public.complete_email_delivery('9a000000-0000-0000-0000-000000000032', '9a000000-0000-0000-0000-000000000042', 'failed', null, 'gmail 503') ->> 'status',
  'cancelled', 'a failure does not turn it back into a retry');
select is(pg_temp.d(2), 'cancelled', 'and it stays cancelled');
select public.complete_email_delivery('9a000000-0000-0000-0000-000000000033', '9a000000-0000-0000-0000-000000000043', 'sent', 'gmail-1');
select is(pg_temp.d(3), 'sent', 'a mail that did go out is recorded');

-- Left behind from before the trigger and the status checks.
update public.email_delivery_jobs set status = 'retry', recipient_id = null where id = '9a000000-0000-0000-0000-000000000031';
update public.email_delivery_jobs set status = 'retry' where id = '9a000000-0000-0000-0000-000000000032';
select public.quarantine_orphan_email_deliveries();
select is(pg_temp.d(1), 'cancelled', 'an orphaned delivery is quarantined');
select is(pg_temp.d(2), 'cancelled', 'so is one revived under a cancelled run');
select is((select last_error from public.email_delivery_jobs where id = '9a000000-0000-0000-0000-000000000031'),
  'quarantined: recipient deleted or campaign cancelled', 'and it says why');

select * from finish();
rollback;
