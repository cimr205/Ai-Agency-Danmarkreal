-- DB-3: a claim leases up to 100 deliveries for two minutes and the worker
-- sends them one by one, so a later run could claim and send the same mail.
-- The worker now renews each lease right before sending and skips a delivery
-- it no longer holds. Renewal also stops mail for a campaign that was paused or
-- cancelled after the claim, and completing a delivery can no longer turn a
-- cancelled one back into a retry.
--
-- DATA-6: deleting a recipient left their queued mail to be sent and made the
-- unsubscribe link in mail already sent lead nowhere. Deliveries already
-- orphaned or left under a cancelled run are cancelled here, before the
-- scheduler is enabled.
--
-- Rollback: redeploy the previous process-campaign-email-jobs and email-track,
-- re-run control_email_campaign and complete_email_delivery (20260901000003),
-- then drop trigger cancel_deleted_recipient_mail on bulk_email_recipients and
-- drop functions cancel_deleted_recipient_mail(),
-- quarantine_orphan_email_deliveries() and renew_email_delivery_lease(uuid,uuid). Quarantined rows carry
-- last_error = 'quarantined: ...'.

create or replace function public.renew_email_delivery_lease(p_delivery_id uuid, p_lock_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_d public.email_delivery_jobs; v_job text; v_campaign text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_d from public.email_delivery_jobs
   where id = p_delivery_id and lock_token = p_lock_token and status = 'processing' for update;
  if not found then return false; end if;
  select status into v_job from public.email_campaign_jobs where id = v_d.campaign_job_id;
  select status into v_campaign from public.bulk_email_campaigns where id = v_d.campaign_id;
  if v_job = 'cancelled' or v_campaign = 'cancelled' then
    update public.email_delivery_jobs set status = 'cancelled', lock_token = null, lease_expires_at = null, updated_at = now() where id = v_d.id;
    return false;
  elsif v_job not in ('queued','scheduled','running') or v_campaign = 'paused' then
    -- Handed back unsent: the claim did not use up one of its attempts.
    update public.email_delivery_jobs set status = case when v_d.attempts > 1 then 'retry' else 'queued' end,
      attempts = greatest(v_d.attempts - 1, 0), lock_token = null, lease_expires_at = null, updated_at = now() where id = v_d.id;
    return false;
  end if;
  update public.email_delivery_jobs set lease_expires_at = now() + interval '2 minutes', updated_at = now() where id = v_d.id;
  return true;
end; $$;
revoke all on function public.renew_email_delivery_lease(uuid,uuid) from public, anon, authenticated;
grant execute on function public.renew_email_delivery_lease(uuid,uuid) to service_role;

-- As in 20260901000003, but cancelling also ends the leases of mail in flight.
-- The token stays on those rows only so that a mail Gmail had already accepted
-- can still be recorded as sent.
create or replace function public.control_email_campaign(
  p_job_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_job public.email_campaign_jobs%rowtype;
  v_status text;
begin
  if auth.uid() is null or v_company_id is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_job from public.email_campaign_jobs
  where id = p_job_id and company_id = v_company_id for update;
  if not found then raise exception 'Campaign job not found' using errcode = 'P0002'; end if;

  v_status := case lower(p_action)
    when 'pause' then 'paused'
    when 'resume' then case when v_job.scheduled_at > now() then 'scheduled' else 'queued' end
    when 'cancel' then 'cancelled'
    else null
  end;
  if v_status is null then raise exception 'Unsupported campaign action' using errcode = '22023'; end if;
  if v_job.status in ('completed','cancelled') then
    raise exception 'Campaign job is already terminal' using errcode = '55000';
  end if;

  update public.email_campaign_jobs
  set status = v_status, updated_at = now(),
      completed_at = case when v_status = 'cancelled' then now() else completed_at end
  where id = p_job_id;
  update public.bulk_email_campaigns
  set status = v_status,
      cancelled_at = case when v_status = 'cancelled' then now() else cancelled_at end
  where id = v_job.campaign_id;
  if v_status = 'cancelled' then
    update public.email_delivery_jobs set status = 'cancelled', lease_expires_at = null, updated_at = now()
    where campaign_job_id = p_job_id and status in ('queued','retry','processing');
  end if;
  return jsonb_build_object('job_id', p_job_id, 'status', v_status);
end;
$$;

-- As in 20260901000003, but only a delivery that is still processing moves on.
create or replace function public.complete_email_delivery(
  p_delivery_id uuid,
  p_lock_token uuid,
  p_status text,
  p_provider_message_id text default null,
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delivery public.email_delivery_jobs%rowtype;
  v_final_status text;
  v_remaining bigint;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_delivery from public.email_delivery_jobs
  where id = p_delivery_id and lock_token = p_lock_token for update;
  if not found then raise exception 'Delivery lease not found' using errcode = 'P0002'; end if;

  -- Cancelled while in flight: a mail that did go out is recorded, nothing else.
  if v_delivery.status <> 'processing' and not (v_delivery.status = 'cancelled' and p_status = 'sent') then
    update public.email_delivery_jobs set lock_token = null, lease_expires_at = null, updated_at = now() where id = p_delivery_id;
    return jsonb_build_object('delivery_id', p_delivery_id, 'status', v_delivery.status);
  end if;

  if p_status in ('sent','suppressed','cancelled') then
    v_final_status := p_status;
  elsif v_delivery.attempts >= v_delivery.max_attempts then
    v_final_status := 'failed';
  else
    v_final_status := 'retry';
  end if;

  update public.email_delivery_jobs
  set status = v_final_status,
      provider_message_id = coalesce(p_provider_message_id, provider_message_id),
      last_error = p_error,
      sent_at = case when v_final_status = 'sent' then now() else sent_at end,
      next_attempt_at = case when v_final_status = 'retry'
        then now() + make_interval(secs => least(3600, 30 * (2 ^ greatest(attempts - 1, 0))))
        else next_attempt_at end,
      lease_expires_at = null, lock_token = null, updated_at = now()
  where id = p_delivery_id;

  update public.bulk_email_recipients
  set status = v_final_status,
      error_message = case when v_final_status in ('retry','failed') then p_error else null end
  where id = v_delivery.recipient_id;

  update public.bulk_email_campaigns c
  set total_sent = (select count(*) from public.email_delivery_jobs d where d.campaign_id = c.id and d.status in ('sent','delivered','opened','clicked')),
      total_errors = (select count(*) from public.email_delivery_jobs d where d.campaign_id = c.id and d.status in ('failed','bounced','complained','suppressed'))
  where c.id = v_delivery.campaign_id;

  select count(*) into v_remaining from public.email_delivery_jobs
  where campaign_job_id = v_delivery.campaign_job_id
    and status in ('queued','retry','processing');
  if v_remaining = 0 then
    update public.email_campaign_jobs set status = 'completed', completed_at = now(), updated_at = now()
    where id = v_delivery.campaign_job_id and status <> 'cancelled';
    update public.bulk_email_campaigns set status = 'completed', completed_at = now()
    where id = v_delivery.campaign_id and status <> 'cancelled';
  end if;

  return jsonb_build_object('delivery_id', p_delivery_id, 'status', v_final_status, 'remaining', v_remaining);
end;
$$;
revoke all on function public.complete_email_delivery(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.complete_email_delivery(uuid,uuid,text,text,text) to service_role;
revoke all on function public.control_email_campaign(uuid,text) from public, anon;
grant execute on function public.control_email_campaign(uuid,text) to authenticated;

create or replace function public.cancel_deleted_recipient_mail()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_job uuid; v_campaign uuid;
begin
  -- Mail already out carries the recipient's id in its unsubscribe link: keep
  -- it on the delivery, which outlives the recipient row.
  for v_job, v_campaign in
    with changed as (
      update public.email_delivery_jobs set
        payload = payload || jsonb_build_object('deleted_recipient_id', old.id),
        status = case when status in ('queued','retry','processing') then 'cancelled' else status end,
        lease_expires_at = null,
        updated_at = now()
      where recipient_id = old.id
      returning campaign_job_id, campaign_id
    ) select distinct campaign_job_id, campaign_id from changed
  loop
    -- Nothing left to send finishes the run, as complete_email_delivery does.
    update public.email_campaign_jobs set status = 'completed', completed_at = now(), updated_at = now()
     where id = v_job and status in ('queued','running','scheduled')
       and not exists (select 1 from public.email_delivery_jobs d where d.campaign_job_id = v_job and d.status in ('queued','retry','processing'));
    if found then
      update public.bulk_email_campaigns set status = 'completed', completed_at = now()
       where id = v_campaign and status <> 'cancelled';
    end if;
  end loop;
  return old;
end; $$;
revoke all on function public.cancel_deleted_recipient_mail() from public, anon, authenticated;

drop trigger if exists cancel_deleted_recipient_mail on public.bulk_email_recipients;
create trigger cancel_deleted_recipient_mail before delete on public.bulk_email_recipients
  for each row execute function public.cancel_deleted_recipient_mail();

-- Recipient ids are set when a run is queued, so a missing one means the
-- recipient was deleted before the trigger above existed. Runs once, below.
create or replace function public.quarantine_orphan_email_deliveries()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.email_delivery_jobs d
     set status = 'cancelled', lock_token = null, lease_expires_at = null, updated_at = now(),
         last_error = 'quarantined: recipient deleted or campaign cancelled'
   where d.status in ('queued','retry','processing')
     and (d.recipient_id is null
          or exists (select 1 from public.email_campaign_jobs j where j.id = d.campaign_job_id and j.status = 'cancelled')
          or exists (select 1 from public.bulk_email_campaigns c where c.id = d.campaign_id and c.status = 'cancelled'));

  update public.email_campaign_jobs j set status = 'completed', completed_at = now(), updated_at = now()
   where j.status in ('queued','running','scheduled')
     and exists (select 1 from public.email_delivery_jobs d where d.campaign_job_id = j.id and d.last_error like 'quarantined:%')
     and not exists (select 1 from public.email_delivery_jobs d where d.campaign_job_id = j.id and d.status in ('queued','retry','processing'));
  update public.bulk_email_campaigns c set status = 'completed', completed_at = now()
   where c.status <> 'cancelled'
     and exists (select 1 from public.email_campaign_jobs j where j.campaign_id = c.id and j.status = 'completed'
                  and exists (select 1 from public.email_delivery_jobs d where d.campaign_job_id = j.id and d.last_error like 'quarantined:%'))
     and not exists (select 1 from public.email_delivery_jobs d where d.campaign_id = c.id and d.status in ('queued','retry','processing'));
end; $$;
revoke all on function public.quarantine_orphan_email_deliveries() from public, anon, authenticated, service_role;
select public.quarantine_orphan_email_deliveries();
