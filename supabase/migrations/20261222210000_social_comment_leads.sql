-- Comment-to-lead. A campaign ties a post to trigger words and the replies
-- the owner approved. Each comment is stored once; an interested commenter
-- becomes a CRM lead with a one-time private-reply basis (Meta allows one
-- private reply per comment within 7 days). Spam and our own comments are
-- kept as evidence but never answered.
--
-- Rollback: drop function ingest_social_comment, mark_comment_private_reply;
-- drop tables social_comment_events, social_comment_campaigns.

create table if not exists public.social_comment_campaigns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram')),
  account_id text not null check (account_id ~ '^[0-9]{1,64}$'),
  post_id text not null check (post_id ~ '^[0-9_]{1,64}$'),
  keywords text[] not null default '{}',
  public_reply text check (public_reply is null or char_length(public_reply) between 2 and 500),
  private_message text check (private_message is null or char_length(private_message) between 2 and 1000),
  offer_id uuid references public.tenant_offers(id) on delete set null,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (company_id, platform, post_id)
);

create table if not exists public.social_comment_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram')),
  account_id text not null,
  comment_id text not null,
  post_id text,
  parent_id text,
  from_id text not null,
  from_name text,
  text text not null default '',
  commented_at timestamptz,
  intent text not null check (intent in ('wants_offer', 'question', 'spam', 'other', 'own_comment')),
  campaign_id uuid references public.social_comment_campaigns(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  private_reply_sent_at timestamptz,
  public_reply_sent_at timestamptz,
  received_at timestamptz not null default now(),
  unique (platform, comment_id)
);
create index if not exists social_comment_events_company_idx on public.social_comment_events(company_id, received_at desc);

alter table public.social_comment_campaigns enable row level security;
alter table public.social_comment_events enable row level security;
drop policy if exists "Members view comment campaigns" on public.social_comment_campaigns;
create policy "Members view comment campaigns" on public.social_comment_campaigns
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Admins manage comment campaigns" on public.social_comment_campaigns;
create policy "Admins manage comment campaigns" on public.social_comment_campaigns
  for all to authenticated
  using (company_id = public.get_user_company_id(auth.uid()) and (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())))
  with check (company_id = public.get_user_company_id(auth.uid()) and (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())));
drop policy if exists "Members view comment events" on public.social_comment_events;
create policy "Members view comment events" on public.social_comment_events
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.social_comment_events from anon, authenticated;
revoke all on public.social_comment_events from anon;
revoke all on public.social_comment_campaigns from anon;

-- _event: {platform, accountId, commentId, postId, parentId, fromId, fromName, text, createdAt}
-- _intent comes from the rule-based classifier; the database re-checks spam/own.
create or replace function public.ingest_social_comment(_event jsonb, _intent text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_platform text := _event ->> 'platform';
  v_account text := _event ->> 'accountId';
  v_company uuid;
  v_campaign public.social_comment_campaigns;
  v_intent text := _intent;
  v_event_id uuid;
  v_customer uuid;
  v_name text := left(coalesce(nullif(trim(_event ->> 'fromName'), ''), 'Kommentar ' || (_event ->> 'fromId')), 200);
  v_created timestamptz;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if v_platform not in ('facebook', 'instagram') or coalesce(_event ->> 'commentId', '') !~ '^[0-9_]{1,64}$' then
    raise exception 'Invalid comment event' using errcode = '22023';
  end if;
  begin v_created := (_event ->> 'createdAt')::timestamptz; exception when others then v_created := null; end;

  if v_platform = 'facebook' then
    select company_id into v_company from public.meta_webhook_sources where page_id = v_account limit 1;
    if v_company is null then
      select company_id into v_company from public.meta_pages where page_id = v_account limit 1;
    end if;
  else
    -- The Instagram professional account id is registered with the campaign.
    select company_id into v_company from public.social_comment_campaigns
     where platform = 'instagram' and account_id = v_account and active limit 1;
  end if;
  if v_company is null then return jsonb_build_object('outcome', 'unknown_account'); end if;

  if (_event ->> 'fromId') = v_account then v_intent := 'own_comment'; end if;
  if v_intent not in ('wants_offer', 'question', 'spam', 'other', 'own_comment') then v_intent := 'other'; end if;

  select * into v_campaign from public.social_comment_campaigns
   where company_id = v_company and platform = v_platform and post_id = (_event ->> 'postId') and active;

  insert into public.social_comment_events(company_id, platform, account_id, comment_id, post_id, parent_id, from_id, from_name,
                                           text, commented_at, intent, campaign_id)
  values (v_company, v_platform, v_account, _event ->> 'commentId', _event ->> 'postId', _event ->> 'parentId',
          _event ->> 'fromId', _event ->> 'fromName', left(coalesce(_event ->> 'text', ''), 2000), v_created, v_intent, v_campaign.id)
  on conflict (platform, comment_id) do nothing
  returning id into v_event_id;
  if v_event_id is null then return jsonb_build_object('outcome', 'duplicate'); end if;

  if v_intent <> 'wants_offer' then
    return jsonb_build_object('outcome', 'stored', 'intent', v_intent, 'event_id', v_event_id, 'company_id', v_company);
  end if;

  -- The same person commenting again is the same lead.
  select id into v_customer from public.customers
   where company_id = v_company and attribution ->> 'social_from_id' = (_event ->> 'fromId') and attribution ->> 'social_platform' = v_platform
   limit 1;
  if v_customer is null then
    insert into public.customers(company_id, name, email, record_type, status, acquisition_source, acquisition_detail, lead_source, attribution, notes)
    values (v_company, v_name, '', 'lead', 'new', 'social_comment', v_platform, v_platform,
            jsonb_build_object('social_platform', v_platform, 'social_from_id', _event ->> 'fromId', 'post_id', _event ->> 'postId',
                               'comment_id', _event ->> 'commentId', 'campaign_id', v_campaign.id),
            left(_event ->> 'text', 500))
    returning id into v_customer;
  end if;
  update public.social_comment_events set customer_id = v_customer where id = v_event_id;

  insert into public.contact_bases(company_id, customer_id, channel, basis, evidence, expires_at)
  values (v_company, v_customer, 'dm', 'inbound_inquiry',
          jsonb_build_object('comment_event_id', v_event_id, 'comment_id', _event ->> 'commentId', 'one_private_reply', true),
          coalesce(v_created, now()) + interval '7 days');

  perform public.emit_workspace_event(v_company, 'lead.inbound', 'social-comment', 'customer', v_customer::text,
    jsonb_build_object('channel', v_platform || '_comment', 'comment_event_id', v_event_id, 'campaign_id', v_campaign.id,
                       'private_reply_until', coalesce(v_created, now()) + interval '7 days'),
    null::uuid, 'social-comment:' || v_platform || ':' || (_event ->> 'commentId'));

  return jsonb_build_object('outcome', 'lead', 'event_id', v_event_id, 'customer_id', v_customer, 'company_id', v_company,
    'campaign_id', v_campaign.id, 'public_reply', v_campaign.public_reply, 'private_message', v_campaign.private_message);
end; $$;
revoke all on function public.ingest_social_comment(jsonb,text) from public, anon, authenticated;
grant execute on function public.ingest_social_comment(jsonb,text) to service_role;

-- Records that the single allowed private reply was sent; a second call fails.
create or replace function public.mark_comment_private_reply(_event_id uuid, _company_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.social_comment_events set private_reply_sent_at = now()
   where id = _event_id and company_id = _company_id and private_reply_sent_at is null
     and coalesce(commented_at, received_at) > now() - interval '7 days';
  return found;
end; $$;
revoke all on function public.mark_comment_private_reply(uuid,uuid) from public, anon, authenticated;
grant execute on function public.mark_comment_private_reply(uuid,uuid) to service_role;
