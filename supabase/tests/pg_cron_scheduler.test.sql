begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

select results_eq(
  $$ select jobname::text from cron.job where jobname like 'scheduler-%' order by jobname $$,
  $$ values ('scheduler-calendar'), ('scheduler-drain'), ('scheduler-journeys'), ('scheduler-maintain'),
            ('scheduler-meta-sync'), ('scheduler-mission-research'), ('scheduler-responses') $$,
  'every job is scheduled once'
);

select is(private.run_scheduled_job('drain'), null, 'nothing is sent before the base URL is set');
select is((select count(*) from private.scheduler_runs), 0::bigint, 'and nothing is recorded');
select is((public.scheduler_health() ->> 'healthy')::boolean, true, 'an inactive scheduler is not a failure');

select ok(
  public.verify_scheduler_secret((select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_secret')),
  'the generated secret verifies'
);
select ok(not public.verify_scheduler_secret(repeat('0', 64)), 'another token does not');
select ok(not has_function_privilege('authenticated', 'public.verify_scheduler_secret(text)', 'execute'), 'users cannot test secrets');
select ok(not has_function_privilege('anon', 'public.scheduler_health()', 'execute'), 'visitors cannot read health');
select ok(not has_function_privilege('authenticated', 'private.run_scheduled_job(text)', 'execute'), 'users cannot start jobs');

-- The transaction is rolled back, so the queued request never leaves the database.
select vault.create_secret('http://127.0.0.1:1/functions/v1', 'scheduler_base_url');
select isnt(private.run_scheduled_job('meta-sync'), null, 'an active scheduler sends the request');
select is((select count(*) from private.scheduler_runs where job = 'meta-sync'), 1::bigint, 'and records it');
select throws_ok($$ select private.run_scheduled_job('campaign-email') $$, 'unknown scheduled job campaign-email', 'bulk mail is not a scheduled job');

select is((public.scheduler_health() ->> 'healthy')::boolean, true, 'a newly activated scheduler gets time to run');

-- Seen from three hours later: one job last failed, one has just succeeded.
insert into private.scheduler_runs (job, request_id, sent_at, status_code, checked_at)
values ('drain', -1, now(), 500, now()),
       ('journeys', -2, now() + interval '3 hours', 200, now());
select ok(private.scheduler_health_at(now() + interval '3 hours') -> 'failing' @> '[{"job":"drain","last_status":500}]', 'a job without a recent success is reported');
select ok(not (private.scheduler_health_at(now() + interval '3 hours') -> 'failing' @> '[{"job":"journeys"}]'), 'a job with a recent success is not');

select * from finish();
rollback;
