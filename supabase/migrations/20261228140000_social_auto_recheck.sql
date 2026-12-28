-- Re-check the account's automation mode when a post is actually sent.

create or replace function public.social_claim_post_for_publish(p_company_id uuid, p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.social_posts;
  a public.social_accounts;
  pol public.social_automation_policies;
  stop boolean;
  tz text;
  at_ts timestamptz;
  same_day integer;
  too_close boolean;
begin
  select * into p from public.social_posts where id = p_post_id and company_id = p_company_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found', 'status', null); end if;

  if p.status in ('scheduled','published') then
    return jsonb_build_object('ok', false, 'code', 'already_done', 'status', p.status);
  end if;
  if p.status = 'scheduling' and p.updated_at > now() - interval '10 minutes' then
    return jsonb_build_object('ok', false, 'code', 'in_progress', 'status', p.status);
  end if;
  if not (
       p.status = 'approved'
    or (p.status = 'failed' and p.next_attempt_at is not null and p.next_attempt_at <= now() and p.attempt_count < 5)
    or p.status = 'scheduling'  -- stale claim (worker died), older than 10 minutes
  ) then
    return jsonb_build_object('ok', false, 'code', 'not_claimable', 'status', p.status);
  end if;
  if p.approval_required and (p.approved_at is null or p.approved_payload_hash is distinct from p.payload_hash) then
    return jsonb_build_object('ok', false, 'code', 'first_publish_needs_approval', 'status', p.status);
  end if;

  select emergency_stop into stop from public.social_settings where company_id = p_company_id;
  if coalesce(stop, false) then return jsonb_build_object('ok', false, 'code', 'emergency_stop', 'status', p.status); end if;

  select * into a from public.social_accounts where id = p.social_account_id and company_id = p_company_id;
  if not found or a.status = 'disconnected' then return jsonb_build_object('ok', false, 'code', 'account_not_connected', 'status', p.status); end if;
  if a.status = 'needs_reauth' then return jsonb_build_object('ok', false, 'code', 'account_needs_reauth', 'status', p.status); end if;

  select * into pol from public.social_automation_policies where social_account_id = a.id and company_id = p_company_id;
  if found and pol.paused then return jsonb_build_object('ok', false, 'code', 'account_paused', 'status', p.status); end if;

  perform pg_advisory_xact_lock(hashtextextended('social_account:' || a.id::text, 0));

  tz := coalesce(pol.timezone, 'Europe/Copenhagen');
  at_ts := coalesce(p.scheduled_for, now());
  select count(*) into same_day from public.social_posts o
   where o.social_account_id = a.id and o.company_id = p_company_id and o.id <> p.id
     and o.status in ('scheduling','scheduled','published')
     and (coalesce(o.scheduled_for, o.updated_at) at time zone tz)::date = (at_ts at time zone tz)::date;
  if same_day >= coalesce(pol.max_posts_per_day, 1) then
    return jsonb_build_object('ok', false, 'code', 'daily_limit', 'status', p.status);
  end if;
  select exists (
    select 1 from public.social_posts o
     where o.social_account_id = a.id and o.company_id = p_company_id and o.id <> p.id
       and o.status in ('scheduling','scheduled','published')
       and abs(extract(epoch from (coalesce(o.scheduled_for, o.updated_at) - at_ts))) < coalesce(pol.min_minutes_between_posts, 240) * 60
  ) into too_close;
  if too_close then return jsonb_build_object('ok', false, 'code', 'min_gap', 'status', p.status); end if;

  -- Approved by AUTO (no person behind it) but the account has since left AUTO: ask a person.
  if not p.approval_required and p.approved_by is null and coalesce(
       (select q.mode from public.social_automation_policies q where q.social_account_id = p.social_account_id and q.company_id = p_company_id),
       'manual') <> 'auto' then
    -- Hand it to a person: an 'approved' post cannot be approved again.
    update public.social_posts
       set status = 'awaiting_approval', approval_required = true, approved_at = null, approved_payload_hash = null,
           next_attempt_at = null, last_error_code = 'first_publish_needs_approval'
     where id = p.id;
    return jsonb_build_object('ok', false, 'code', 'first_publish_needs_approval', 'status', 'awaiting_approval');
  end if;

  update public.social_posts
     set status = 'scheduling', attempt_count = attempt_count + 1, next_attempt_at = null
   where id = p.id
   returning * into p;
  return jsonb_build_object('ok', true, 'post', to_jsonb(p));
end $$;

revoke all on function public.social_claim_post_for_publish(uuid, uuid) from public, anon, authenticated;
grant execute on function public.social_claim_post_for_publish(uuid, uuid) to service_role;
