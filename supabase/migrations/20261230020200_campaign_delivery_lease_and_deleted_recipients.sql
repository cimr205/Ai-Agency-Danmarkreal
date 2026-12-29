-- DB-3: a claim leases up to 100 deliveries for two minutes and the worker
-- sends them one by one, so a later run could claim and send the same mail.
-- The worker now renews each lease right before sending and skips a delivery
-- it no longer holds.
--
-- DATA-6: deleting a recipient left their queued mail to be sent and made the
-- unsubscribe link in mail already sent lead nowhere.
--
-- Rollback: redeploy the previous process-campaign-email-jobs and email-track,
-- then drop trigger cancel_deleted_recipient_mail on bulk_email_recipients and
-- drop functions cancel_deleted_recipient_mail() and
-- renew_email_delivery_lease(uuid,uuid).

create or replace function public.renew_email_delivery_lease(p_delivery_id uuid, p_lock_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.email_delivery_jobs set lease_expires_at = now() + interval '2 minutes', updated_at = now()
   where id = p_delivery_id and lock_token = p_lock_token and status = 'processing';
  return found;
end; $$;
revoke all on function public.renew_email_delivery_lease(uuid,uuid) from public, anon, authenticated;
grant execute on function public.renew_email_delivery_lease(uuid,uuid) to service_role;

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
