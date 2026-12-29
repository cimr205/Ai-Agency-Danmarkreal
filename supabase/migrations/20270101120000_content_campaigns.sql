-- One upload → one content campaign with a draft per social platform, and the
-- send state for the approved replies to comments on its posts.
--
-- Security: the owner of an Instagram account id was taken from
-- social_comment_campaigns, which any company admin could insert with any id
-- and so receive another company's comments. Rows are now written only by the
-- content-campaign function, after it has checked the account against the
-- company's own connected Page.
--
-- Rollback: drop function claim_comment_reply, set_content_variant; drop table
-- social_reply_claims; restore social_reply_window from
-- 20261223170000_social_conversations.sql; drop table content_campaigns; alter table social_comment_campaigns
-- drop column content_campaign_id; alter table social_comment_events drop column
-- reply_error; drop the content-media policies and bucket; restore insert/update
-- grants on social_comment_campaigns.

create table if not exists public.content_campaigns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  brief text not null check (char_length(brief) between 1 and 4000),
  keyword text not null check (char_length(keyword) between 2 and 30),
  offer_url text check (offer_url is null or (offer_url ~ '^https://' and char_length(offer_url) <= 500)),
  media_path text,
  variants jsonb not null default '{}'::jsonb,
  model text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists content_campaigns_company_idx on public.content_campaigns(company_id, created_at desc);

alter table public.content_campaigns enable row level security;
drop policy if exists "Members view content campaigns" on public.content_campaigns;
create policy "Members view content campaigns" on public.content_campaigns
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Members edit content campaigns" on public.content_campaigns;
create policy "Members edit content campaigns" on public.content_campaigns
  for update to authenticated
  using (company_id = public.get_user_company_id(auth.uid()))
  with check (company_id = public.get_user_company_id(auth.uid()));
revoke all on public.content_campaigns from anon;
revoke insert, delete, update on public.content_campaigns from authenticated;
grant update (variants, updated_at) on public.content_campaigns to authenticated;

alter table public.social_comment_campaigns
  add column if not exists content_campaign_id uuid references public.content_campaigns(id) on delete set null;
revoke insert, update on public.social_comment_campaigns from authenticated;

alter table public.social_comment_events add column if not exists reply_error text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('content-media', 'content-media', false, 104857600, array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime'])
on conflict (id) do nothing;

drop policy if exists "content_media_insert_own_company" on storage.objects;
create policy "content_media_insert_own_company" on storage.objects for insert to authenticated
  with check (bucket_id = 'content-media' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text);
drop policy if exists "content_media_select_own_company" on storage.objects;
create policy "content_media_select_own_company" on storage.objects for select to authenticated
  using (bucket_id = 'content-media' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text);

-- Instagram rules written before account ownership was checked are not trusted.
update public.social_comment_campaigns set active = false
 where platform = 'instagram' and content_campaign_id is null;

-- One automatic answer per person per campaign, also for concurrent comments
-- and for the same campaign published as several posts.
create table if not exists public.social_reply_claims (
  company_id uuid not null references public.companies(id) on delete cascade,
  scope_id uuid not null,
  platform text not null,
  from_id text not null,
  event_id uuid not null references public.social_comment_events(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  primary key (company_id, scope_id, platform, from_id)
);
alter table public.social_reply_claims enable row level security;
revoke all on public.social_reply_claims from anon, authenticated;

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

-- Changes one platform's text without overwriting edits to the others.
create or replace function public.set_content_variant(_id uuid, _platform text, _text text)
returns void
language sql security invoker set search_path = public as $$
  update public.content_campaigns
     set variants = jsonb_set(variants, array[_platform, 'text'], to_jsonb(left(_text, 5000))), updated_at = now()
   where id = _id and variants ? _platform;
$$;
revoke all on function public.set_content_variant(uuid,text,text) from public, anon;
grant execute on function public.set_content_variant(uuid,text,text) to authenticated;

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
