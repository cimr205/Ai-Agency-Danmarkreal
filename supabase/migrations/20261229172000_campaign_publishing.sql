-- Publishing a content campaign through the existing OpenPost pipeline, and
-- automatic public replies to YouTube comments collected by OpenPost.
--
-- TikTok replies are not included: OpenPost collects no TikTok comments.
--
-- Rollback: drop function ingest_openpost_comment; restore social_reply_window
-- from 20261229171000; delete rows for the new platforms/source kind, then
-- restore the previous check constraints; drop social_posts.publish_settings,
-- social_comment_campaigns.last_polled_at, activated_at and poll_cursor,
-- social_comment_events.reply_queued_at.

alter table public.social_accounts drop constraint if exists social_accounts_platform_check;
alter table public.social_accounts add constraint social_accounts_platform_check
  check (platform in ('instagram','tiktok','facebook','linkedin','youtube','googlebusiness'));

alter table public.social_posts add column if not exists publish_settings jsonb not null default '{}'::jsonb;
alter table public.social_posts drop constraint if exists social_posts_platform_check;
alter table public.social_posts add constraint social_posts_platform_check
  check (platform in ('instagram','tiktok','facebook','linkedin','youtube','googlebusiness'));
alter table public.social_posts drop constraint if exists social_posts_source_kind_check;
alter table public.social_posts add constraint social_posts_source_kind_check
  check (source_kind in ('ugcdrop','content_campaign'));
-- A campaign file lives in the private bucket and must be the company's own.
alter table public.social_posts drop constraint if exists social_posts_media_url_check;
alter table public.social_posts add constraint social_posts_media_url_check check (
  (source_kind = 'ugcdrop' and media_url ~ '^https://')
  or (source_kind = 'content_campaign' and starts_with(media_url, 'content-media:' || company_id::text || '/') and media_url !~ '\.\.')
);
alter table public.social_posts drop constraint if exists social_posts_media_mime_check;
alter table public.social_posts add constraint social_posts_media_mime_check check (
  media_mime like 'video/%' or (source_kind = 'content_campaign' and media_mime in ('image/jpeg','image/png','image/webp'))
);

alter table public.social_comment_campaigns drop constraint if exists social_comment_campaigns_platform_check;
alter table public.social_comment_campaigns add constraint social_comment_campaigns_platform_check
  check (platform in ('facebook','instagram','youtube'));
alter table public.social_comment_campaigns drop constraint if exists social_comment_campaigns_account_id_check;
alter table public.social_comment_campaigns add constraint social_comment_campaigns_account_id_check check (
  account_id ~ case when platform = 'youtube' then '^[A-Za-z0-9_-]{1,64}$' else '^[0-9]{1,64}$' end);
alter table public.social_comment_campaigns drop constraint if exists social_comment_campaigns_post_id_check;
alter table public.social_comment_campaigns add constraint social_comment_campaigns_post_id_check check (
  post_id ~ case when platform = 'youtube' then '^[A-Za-z0-9_-]{1,64}$' else '^[0-9_]{1,64}$' end);
alter table public.social_comment_campaigns add column if not exists last_polled_at timestamptz;
-- When the reply was last turned on, and where an unfinished read of the comments stopped.
alter table public.social_comment_campaigns add column if not exists activated_at timestamptz not null default now();
alter table public.social_comment_campaigns add column if not exists poll_cursor text;

alter table public.social_comment_events drop constraint if exists social_comment_events_platform_check;
alter table public.social_comment_events add constraint social_comment_events_platform_check
  check (platform in ('facebook','instagram','youtube'));
-- OpenPost queues a reply; it counts as sent only once OpenPost reports it.
alter table public.social_comment_events add column if not exists reply_queued_at timestamptz;

-- A comment on an OpenPost publication that has an active rule. The company
-- comes from the rule, never from the comment.
create or replace function public.ingest_openpost_comment(_rule_id uuid, _event jsonb, _intent text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rule public.social_comment_campaigns;
  v_intent text := case when _intent in ('wants_offer','question','spam','other') then _intent else 'other' end;
  v_from text := _event ->> 'fromId';
  v_name text := left(coalesce(nullif(trim(_event ->> 'fromName'), ''), 'YouTube ' || right(coalesce(_event ->> 'fromId', ''), 4)), 200);
  v_created timestamptz;
  v_event_id uuid;
  v_customer uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_rule from public.social_comment_campaigns where id = _rule_id and platform = 'youtube' and active;
  if not found then return jsonb_build_object('outcome', 'no_rule'); end if;
  if coalesce(_event ->> 'commentId', '') = '' or coalesce(v_from, '') = '' then
    raise exception 'Invalid comment event' using errcode = '22023';
  end if;
  begin v_created := (_event ->> 'createdAt')::timestamptz; exception when others then v_created := null; end;

  insert into public.social_comment_events(company_id, platform, account_id, comment_id, post_id, from_id, from_name, text, commented_at, intent, campaign_id)
  values (v_rule.company_id, 'youtube', v_rule.account_id, _event ->> 'commentId', v_rule.post_id, v_from, _event ->> 'fromName',
          left(coalesce(_event ->> 'text', ''), 2000), v_created, v_intent, v_rule.id)
  on conflict (platform, comment_id) do nothing
  returning id into v_event_id;
  if v_event_id is null then return jsonb_build_object('outcome', 'duplicate'); end if;
  if v_intent <> 'wants_offer' then
    return jsonb_build_object('outcome', 'stored', 'event_id', v_event_id, 'company_id', v_rule.company_id);
  end if;

  -- Two comments from one person at the same time must not make two leads.
  perform pg_advisory_xact_lock(hashtextextended('youtube_lead:' || v_rule.company_id::text || ':' || v_from, 0));
  select id into v_customer from public.customers
   where company_id = v_rule.company_id and attribution ->> 'social_from_id' = v_from and attribution ->> 'social_platform' = 'youtube'
   limit 1;
  if v_customer is null then
    insert into public.customers(company_id, name, email, record_type, status, acquisition_source, acquisition_detail, lead_source, attribution, notes)
    values (v_rule.company_id, v_name, '', 'lead', 'new', 'social_comment', 'youtube', 'youtube',
            jsonb_build_object('social_platform', 'youtube', 'social_from_id', v_from, 'post_id', v_rule.post_id,
                               'comment_id', _event ->> 'commentId', 'campaign_id', v_rule.id),
            left(_event ->> 'text', 500))
    returning id into v_customer;
  end if;
  update public.social_comment_events set customer_id = v_customer where id = v_event_id;

  -- No contact basis for direct messages: YouTube has none to send.
  perform public.emit_workspace_event(v_rule.company_id, 'lead.inbound', 'social-comment', 'customer', v_customer::text,
    jsonb_build_object('channel', 'youtube_comment', 'comment_event_id', v_event_id, 'campaign_id', v_rule.id),
    null::uuid, 'social-comment:youtube:' || (_event ->> 'commentId'));

  return jsonb_build_object('outcome', 'lead', 'event_id', v_event_id, 'customer_id', v_customer,
    'company_id', v_rule.company_id, 'campaign_id', v_rule.id);
end; $$;
revoke all on function public.ingest_openpost_comment(uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.ingest_openpost_comment(uuid,jsonb,text) to service_role;

create or replace function public.social_reply_window(_company_id uuid, _customer_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_last public.social_messages; v_comment public.social_comment_events; v_sent int;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if exists (select 1 from public.sales_journeys where company_id = _company_id and customer_id = _customer_id and stage = 'opted_out') then
    return jsonb_build_object('open', false, 'reason', 'opted_out');
  end if;
  select * into v_last from public.social_messages
   where company_id = _company_id and customer_id = _customer_id and direction = 'inbound'
   order by sent_at desc limit 1;
  if found and v_last.sent_at > now() - interval '24 hours' then
    return jsonb_build_object('open', true, 'mode', 'standard', 'platform', v_last.platform, 'account_id', v_last.account_id,
                              'recipient_id', v_last.contact_id, 'until', v_last.sent_at + interval '24 hours');
  end if;

  select * into v_comment from public.social_comment_events e
   where e.company_id = _company_id and e.customer_id = _customer_id and e.private_reply_sent_at is null
     -- Private replies exist only on Meta.
     and e.platform in ('facebook', 'instagram')
     -- A comment with the campaign keyword is answered by the owner's approved text only.
     and not exists (select 1 from public.social_comment_campaigns cc
                      where cc.id = e.campaign_id and cc.content_campaign_id is not null and cc.private_message is not null
                        and exists (select 1 from unnest(cc.keywords) k where position(lower(k) in lower(e.text)) > 0))
     and coalesce(commented_at, received_at) > now() - interval '7 days'
   order by coalesce(commented_at, received_at) desc limit 1;
  if found then
    if v_comment.platform = 'instagram' then
      select count(*) into v_sent from public.social_messages
       where account_id = v_comment.account_id and direction = 'outbound' and kind = 'private_reply' and sent_at > now() - interval '1 hour';
      if v_sent >= 750 then return jsonb_build_object('open', false, 'reason', 'rate_limited', 'retry_after_seconds', 3600); end if;
    end if;
    return jsonb_build_object('open', true, 'mode', 'private_reply', 'platform', v_comment.platform, 'account_id', v_comment.account_id,
                              'recipient_id', v_comment.from_id, 'comment_id', v_comment.comment_id, 'comment_event_id', v_comment.id,
                              'until', coalesce(v_comment.commented_at, v_comment.received_at) + interval '7 days');
  end if;
  return jsonb_build_object('open', false,
    'reason', case when v_last.id is not null or exists (select 1 from public.social_comment_events where company_id = _company_id and customer_id = _customer_id)
                   then 'window_closed' else 'no_social_contact' end);
end; $$;
revoke all on function public.social_reply_window(uuid,uuid) from public, anon, authenticated;
grant execute on function public.social_reply_window(uuid,uuid) to service_role;

create or replace function public.claim_comment_reply(_event_id uuid, _company_id uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare v_event public.social_comment_events; v_rule public.social_comment_campaigns; v_rows int;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_event from public.social_comment_events where id = _event_id and company_id = _company_id;
  if not found then return 'no_rule'; end if;
  select * into v_rule from public.social_comment_campaigns where id = v_event.campaign_id and company_id = _company_id and active;
  if not found then return 'no_rule'; end if;
  -- Written while the reply was off, or before the current keyword: never answered.
  if coalesce(v_event.commented_at, v_event.received_at) < v_rule.activated_at then return 'before_activation'; end if;
  if not exists (select 1 from unnest(v_rule.keywords) k where position(lower(k) in lower(v_event.text)) > 0) then
    return 'no_rule';
  end if;
  if exists (select 1 from public.social_settings where company_id = _company_id and emergency_stop) then return 'emergency_stop'; end if;
  if coalesce(v_event.commented_at, v_event.received_at) <= now() - interval '7 days' then return 'window_closed'; end if;
  if exists (select 1 from public.sales_journeys where company_id = _company_id and customer_id = v_event.customer_id and stage = 'opted_out') then
    return 'opted_out';
  end if;
  if v_event.platform = 'instagram' and (select count(*) from public.social_messages
       where account_id = v_event.account_id and direction = 'outbound' and kind = 'private_reply' and sent_at > now() - interval '1 hour') >= 750 then
    return 'rate_limited';
  end if;
  insert into public.social_reply_claims(company_id, scope_id, platform, from_id, event_id)
  values (_company_id, coalesce(v_rule.content_campaign_id, v_rule.id), v_event.platform, v_event.from_id, _event_id)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  return case when v_rows = 1 then 'claimed' else 'already_answered' end;
end; $$;
revoke all on function public.claim_comment_reply(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_comment_reply(uuid,uuid) to service_role;

-- A rule must not outlive the connection it was checked against: it decides who
-- receives comments on an Instagram account and whether they are answered.
create or replace function public.stop_meta_comment_rules()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'meta_pages' then
    -- Instagram rules name an account, not a Page, so all of them are turned off.
    update public.social_comment_campaigns set active = false
     where company_id = old.company_id and active
       and (platform = 'instagram' or (platform = 'facebook' and account_id = old.page_id));
    return old;
  end if;
  if tg_op = 'DELETE' or new.status is distinct from 'connected' then
    update public.social_comment_campaigns set active = false
     where company_id = old.company_id and active and platform in ('facebook', 'instagram');
  end if;
  return coalesce(new, old);
end; $$;
revoke all on function public.stop_meta_comment_rules() from public, anon, authenticated;

drop trigger if exists stop_comment_rules_on_page_removal on public.meta_pages;
create trigger stop_comment_rules_on_page_removal after delete on public.meta_pages
  for each row execute function public.stop_meta_comment_rules();
drop trigger if exists stop_comment_rules_on_disconnect on public.meta_connections;
create trigger stop_comment_rules_on_disconnect after update of status or delete on public.meta_connections
  for each row execute function public.stop_meta_comment_rules();
