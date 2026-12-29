-- A delivery lease can only be renewed by its holder, and deleting a recipient
-- cancels their queued mail while keeping the unsubscribe link resolvable.
begin;
select plan(5);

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

select * from finish();
rollback;
