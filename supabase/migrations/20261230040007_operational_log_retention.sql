-- SRE-11: operational logs kept full payloads for ever. This function empties
-- the payload of old, finished rows; the rows, their ids and idempotency keys
-- stay, so a replayed provider event is still recognised.
--
-- NOT SCHEDULED. The owner decides the period and when to run it. A dry run
-- (the default) only counts. Never touched: Stripe receipts and anything else
-- used as bookkeeping or audit evidence (payments, invoices, ai_action_audit,
-- growth_audit_log, consent and delivery events, journey steps and runs).
--
--   select public.redact_operational_log_payloads(365);          -- count
--   select public.redact_operational_log_payloads(365, false);   -- redact
--
-- Rollback: drop function redact_operational_log_payloads. Redacted payloads
-- cannot be restored.

create or replace function public.redact_operational_log_payloads(_older_than_days integer, _dry_run boolean default true, _batch integer default 5000)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_before timestamptz; v_limit integer := greatest(1, least(coalesce(_batch, 5000), 50000));
  v_receipts integer; v_meta integer; v_phone integer; v_steps integer;
begin
  if auth.role() <> 'service_role' and session_user <> 'postgres' then raise exception 'Service role required' using errcode = '42501'; end if;
  -- Providers retry for days; a short period would remove evidence still in use.
  if _older_than_days is null or _older_than_days < 90 then raise exception 'The period must be at least 90 days' using errcode = '22023'; end if;
  v_before := now() - make_interval(days => _older_than_days);

  if _dry_run is not false then
    select count(*) into v_receipts from public.provider_webhook_receipts
      where received_at < v_before and status in ('processed', 'ignored') and provider not like 'stripe%' and payload <> '{}'::jsonb;
    select count(*) into v_meta from public.meta_leadgen_events
      where received_at < v_before and status in ('processed', 'skipped_unmatched_page') and raw <> '{}'::jsonb;
    select count(*) into v_phone from public.phone_call_events where created_at < v_before and payload <> '{}'::jsonb;
    select count(*) into v_steps from public.workflow_step_runs
      where completed_at < v_before and status in ('completed', 'cancelled') and (input <> '{}'::jsonb or output is not null);
  else
    update public.provider_webhook_receipts set payload = '{}'::jsonb where id in (
      select id from public.provider_webhook_receipts
       where received_at < v_before and status in ('processed', 'ignored') and provider not like 'stripe%' and payload <> '{}'::jsonb limit v_limit);
    get diagnostics v_receipts = row_count;
    update public.meta_leadgen_events set raw = '{}'::jsonb where id in (
      select id from public.meta_leadgen_events
       where received_at < v_before and status in ('processed', 'skipped_unmatched_page') and raw <> '{}'::jsonb limit v_limit);
    get diagnostics v_meta = row_count;
    update public.phone_call_events set payload = '{}'::jsonb where id in (
      select id from public.phone_call_events where created_at < v_before and payload <> '{}'::jsonb limit v_limit);
    get diagnostics v_phone = row_count;
    update public.workflow_step_runs set input = '{}'::jsonb, output = null where id in (
      select id from public.workflow_step_runs
       where completed_at < v_before and status in ('completed', 'cancelled') and (input <> '{}'::jsonb or output is not null) limit v_limit);
    get diagnostics v_steps = row_count;
  end if;
  return jsonb_build_object('dry_run', _dry_run is not false, 'before', v_before, 'provider_webhook_receipts', v_receipts,
    'meta_leadgen_events', v_meta, 'phone_call_events', v_phone, 'workflow_step_runs', v_steps);
end; $$;
revoke all on function public.redact_operational_log_payloads(integer,boolean,integer) from public, anon, authenticated;
grant execute on function public.redact_operational_log_payloads(integer,boolean,integer) to service_role;
