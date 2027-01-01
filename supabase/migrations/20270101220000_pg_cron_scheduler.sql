-- Timing for the background jobs moves from GitHub cron, which starts them hours
-- late, into the database. Nothing is sent until the vault secret
-- 'scheduler_base_url' holds this project's functions URL, so CI, local and
-- preview databases never call production. See docs/workflow-scheduler.md.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- The scheduler's own credential. Generated here; no person handles it.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'scheduler_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'scheduler_secret');
  end if;
end $$;

create or replace function public.verify_scheduler_secret(candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select decrypted_secret = candidate from vault.decrypted_secrets where name = 'scheduler_secret'),
    false
  );
$$;

create table if not exists private.scheduler_runs (
  id bigint generated always as identity primary key,
  job text not null,
  request_id bigint not null,
  sent_at timestamptz not null default now(),
  status_code integer,
  checked_at timestamptz
);
revoke all on private.scheduler_runs from public, anon, authenticated;

-- pg_net answers later and keeps the answers for a few hours only, so the status
-- code is copied next to the request that caused it.
create or replace function private.record_scheduler_responses()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.scheduler_runs r
     set status_code = coalesce(h.status_code, 0), checked_at = now()
    from net._http_response h
   where r.checked_at is null and h.id = r.request_id;
  delete from private.scheduler_runs where sent_at < now() - interval '7 days';
end $$;

-- Job names map to fixed functions and bodies; no caller can choose a URL.
create or replace function private.run_scheduled_job(job text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_url text;
  token text;
  target text;
  payload jsonb;
  timeout_ms integer := 150000;
  request bigint;
begin
  case job
    when 'drain' then
      target := 'workflow-runner'; timeout_ms := 90000;
      payload := jsonb_build_object('action', 'drain', 'limit', 25, 'worker_id', 'pgcron-' || gen_random_uuid()::text);
    when 'journeys' then target := 'journey-tick'; payload := '{"task":"journeys"}';
    when 'calendar' then target := 'journey-tick'; payload := '{"task":"calendar"}';
    when 'maintain' then target := 'journey-tick'; payload := '{"task":"maintain"}';
    when 'mission-research' then
      target := 'mission-research'; timeout_ms := 120000; payload := '{"action":"drain","limit":3}';
    when 'meta-sync' then target := 'meta-sync'; payload := '{"action":"sync-due"}';
    else raise exception 'unknown scheduled job %', job;
  end case;

  select decrypted_secret into base_url from vault.decrypted_secrets where name = 'scheduler_base_url';
  if base_url is null then return null; end if;
  select decrypted_secret into token from vault.decrypted_secrets where name = 'scheduler_secret';

  select net.http_post(
    url := rtrim(base_url, '/') || '/' || target,
    body := payload,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  ) into request;
  insert into private.scheduler_runs (job, request_id) values (job, request);
  return request;
end $$;

-- Job names and status codes only: the answer ends up in public workflow logs.
create or replace function private.scheduler_health_at(moment timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  activated timestamptz;
  failing jsonb;
begin
  select created_at into activated from vault.secrets where name = 'scheduler_base_url';
  if activated is null then
    return jsonb_build_object('configured', false, 'healthy', true, 'failing', '[]'::jsonb);
  end if;
  perform private.record_scheduler_responses();

  select coalesce(jsonb_agg(jsonb_build_object('job', j.job, 'last_status', l.status_code) order by j.job), '[]'::jsonb)
    into failing
    from (values ('drain', interval '30 minutes'), ('journeys', interval '30 minutes'),
                 ('calendar', interval '30 minutes'), ('mission-research', interval '30 minutes'),
                 ('meta-sync', interval '30 minutes'), ('maintain', interval '150 minutes')) as j(job, max_age)
    left join lateral (
      select r.status_code from private.scheduler_runs r
       where r.job = j.job and r.checked_at is not null order by r.id desc limit 1
    ) l on true
   where activated < moment - j.max_age
     and not exists (
       select 1 from private.scheduler_runs r
        where r.job = j.job and r.status_code between 200 and 299 and r.sent_at > moment - j.max_age
     );

  return jsonb_build_object('configured', true, 'healthy', failing = '[]'::jsonb, 'failing', failing);
end $$;

-- A job gets one full window after activation before it counts as missing.
create or replace function public.scheduler_health()
returns jsonb
language sql
security definer
set search_path = ''
as $$ select private.scheduler_health_at(now()) $$;

revoke all on function public.verify_scheduler_secret(text) from public, anon, authenticated;
grant execute on function public.verify_scheduler_secret(text) to service_role;
revoke all on function public.scheduler_health() from public, anon, authenticated;
grant execute on function public.scheduler_health() to service_role;
revoke all on function private.record_scheduler_responses() from public, anon, authenticated;
revoke all on function private.run_scheduled_job(text) from public, anon, authenticated;
revoke all on function private.scheduler_health_at(timestamptz) from public, anon, authenticated;

select cron.schedule('scheduler-drain', '*/5 * * * *', $job$select private.run_scheduled_job('drain')$job$);
select cron.schedule('scheduler-journeys', '*/5 * * * *', $job$select private.run_scheduled_job('journeys')$job$);
select cron.schedule('scheduler-mission-research', '1-59/5 * * * *', $job$select private.run_scheduled_job('mission-research')$job$);
select cron.schedule('scheduler-calendar', '2-59/5 * * * *', $job$select private.run_scheduled_job('calendar')$job$);
select cron.schedule('scheduler-meta-sync', '3-59/5 * * * *', $job$select private.run_scheduled_job('meta-sync')$job$);
select cron.schedule('scheduler-maintain', '17 * * * *', $job$select private.run_scheduled_job('maintain')$job$);
select cron.schedule('scheduler-responses', '* * * * *', $job$select private.record_scheduler_responses()$job$);
