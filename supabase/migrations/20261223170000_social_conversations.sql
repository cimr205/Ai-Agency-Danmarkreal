-- Facebook and Instagram conversations in the same sales journey as e-mail.
-- An inbound DM is stored once, joins (or opens) the customer's journey and
-- wakes the closer; replies go out through the same gate and policy as mail.
--
-- Meta's own limits are enforced here, not in the model (verified against
-- developers.facebook.com, December 2026):
--   * standard messaging window: 24 hours after the person's last message;
--   * private reply to a comment: one message, within 7 days of the comment;
--     follow-ups only after the person answers (then the 24-hour window);
--   * Instagram private replies: 750 calls per hour per professional account.
-- Outside these windows nothing is sent; the journey waits for the owner.
--
-- Rollback: drop function social_reply_window, record_social_message;
-- drop trigger zz_journey_on_social_message on social_messages; drop table social_messages;
-- delete from ai_action_catalog where action_name = 'social.message';
-- and restore trg_journey_on_customer from 20261223100000_sales_journeys.sql.

create table if not exists public.social_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  platform text not null check (platform in ('facebook', 'instagram')),
  account_id text not null check (account_id ~ '^[0-9]{1,64}$'),
  contact_id text not null check (contact_id ~ '^[0-9]{1,64}$'),
  direction text not null check (direction in ('inbound', 'outbound')),
  kind text not null default 'message' check (kind in ('message', 'private_reply')),
  comment_event_id uuid references public.social_comment_events(id) on delete set null,
  external_id text not null check (char_length(external_id) between 1 and 200),
  body text not null default '' check (char_length(body) <= 4000),
  autopilot_action_id uuid references public.autopilot_actions(id) on delete set null,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (company_id, platform, external_id)
);
create index if not exists social_messages_customer_idx on public.social_messages(company_id, customer_id, sent_at desc);
create index if not exists social_messages_rate_idx on public.social_messages(account_id, kind, sent_at) where direction = 'outbound';

alter table public.social_messages enable row level security;
drop policy if exists "Members view social messages" on public.social_messages;
create policy "Members view social messages" on public.social_messages
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.social_messages from anon, authenticated;
revoke all on public.social_messages from anon;

insert into public.ai_action_catalog
  (action_name, category, risk, autonomy, resource_field, amount_field, discount_field, requires_frequency_cap, sensitive_scope, description_key)
values ('social.message', 'social', 'high', 'grantable', 'recipient', null, null, true, null, 'socialMessage')
on conflict (action_name) do nothing;

-- The company that owns a Page or Instagram professional account.
create or replace function public.social_account_company(_platform text, _account_id text)
returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select company_id from public.meta_webhook_sources where _platform = 'facebook' and page_id = _account_id limit 1),
    (select company_id from public.meta_pages where _platform = 'facebook' and page_id = _account_id limit 1),
    (select company_id from public.social_comment_campaigns where platform = _platform and account_id = _account_id and active limit 1));
$$;
revoke all on function public.social_account_company(text,text) from public, anon, authenticated;
grant execute on function public.social_account_company(text,text) to service_role;

-- Stores one message. Inbound: the sender is matched to (or becomes) a lead.
-- Outbound: only for a customer of the account's company.
create or replace function public.record_social_message(_message jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_platform text := _message ->> 'platform';
  v_account text := _message ->> 'accountId';
  v_contact text := _message ->> 'contactId';
  v_direction text := coalesce(_message ->> 'direction', 'inbound');
  v_company uuid;
  v_customer uuid;
  v_id uuid;
  v_at timestamptz;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if v_platform not in ('facebook', 'instagram') or coalesce(v_account, '') !~ '^[0-9]{1,64}$' or coalesce(v_contact, '') !~ '^[0-9]{1,64}$'
     or coalesce(_message ->> 'externalId', '') = '' or v_direction not in ('inbound', 'outbound') then
    raise exception 'Invalid social message' using errcode = '22023';
  end if;
  begin v_at := coalesce((_message ->> 'at')::timestamptz, now()); exception when others then v_at := now(); end;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;

  v_company := public.social_account_company(v_platform, v_account);
  if v_company is null then return jsonb_build_object('outcome', 'unknown_account'); end if;

  if v_direction = 'inbound' then
    -- Our own messages come back as echoes; they are not the customer talking.
    if v_contact = v_account then return jsonb_build_object('outcome', 'own_message'); end if;
    select id into v_customer from public.customers
     where company_id = v_company and attribution ->> 'social_from_id' = v_contact and attribution ->> 'social_platform' = v_platform
     order by created_at limit 1;
    if v_customer is null then
      insert into public.customers(company_id, name, email, record_type, status, acquisition_source, acquisition_detail, lead_source, attribution, notes)
      values (v_company, coalesce(nullif(left(_message ->> 'contactName', 120), ''), initcap(v_platform) || ' ' || right(v_contact, 4)), '', 'lead', 'new',
              'social_dm', v_platform, v_platform,
              jsonb_build_object('social_platform', v_platform, 'social_from_id', v_contact, 'social_account_id', v_account),
              left(_message ->> 'text', 500))
      returning id into v_customer;
    end if;
    if lower(coalesce(_message ->> 'text', '')) ~ '(^|\n)\s*stop\s*[.!]?\s*(\n|$)'
       or lower(coalesce(_message ->> 'text', '')) ~ '(afmeld|frameld|unsubscribe|fjern mig|slet mig|ikke kontakte mig|stop med at skrive|ønsker ikke flere)' then
      -- Same rule as e-mail: "stop" withdraws every basis at once, no model judgement.
      update public.contact_bases set withdrawn_at = now(), withdrawn_reason = 'reply_unsubscribe'
       where company_id = v_company and customer_id = v_customer and withdrawn_at is null;
    else
      -- Writing to the company is an inquiry; the basis lasts as long as Meta's window.
      insert into public.contact_bases(company_id, customer_id, channel, basis, evidence, expires_at)
      values (v_company, v_customer, 'dm', 'inbound_inquiry',
              jsonb_build_object('platform', v_platform, 'message', _message ->> 'externalId'), v_at + interval '24 hours');
    end if;
  else
    v_customer := nullif(_message ->> 'customerId', '')::uuid;
    if v_customer is null or not exists (select 1 from public.customers where id = v_customer and company_id = v_company) then
      raise exception 'Customer not in this company' using errcode = '42501';
    end if;
  end if;

  insert into public.social_messages(company_id, customer_id, platform, account_id, contact_id, direction, kind, comment_event_id,
                                     external_id, body, autopilot_action_id, sent_at)
  values (v_company, v_customer, v_platform, v_account, v_contact, v_direction,
          coalesce(nullif(_message ->> 'kind', ''), 'message'),
          (select id from public.social_comment_events where id = nullif(_message ->> 'commentEventId', '')::uuid and company_id = v_company),
          left(_message ->> 'externalId', 200), left(coalesce(_message ->> 'text', ''), 4000),
          (select id from public.autopilot_actions where id = nullif(_message ->> 'actionId', '')::uuid and company_id = v_company),
          v_at)
  on conflict (company_id, platform, external_id) do nothing
  returning id into v_id;
  if v_id is null then return jsonb_build_object('outcome', 'duplicate', 'company_id', v_company, 'customer_id', v_customer); end if;

  if v_direction = 'outbound' and _message ->> 'kind' = 'private_reply' then
    update public.social_comment_events set private_reply_sent_at = coalesce(private_reply_sent_at, now())
     where id = nullif(_message ->> 'commentEventId', '')::uuid and company_id = v_company;
  end if;
  return jsonb_build_object('outcome', 'stored', 'id', v_id, 'company_id', v_company, 'customer_id', v_customer);
end; $$;
revoke all on function public.record_social_message(jsonb) from public, anon, authenticated;
grant execute on function public.record_social_message(jsonb) to service_role;

-- How the company may answer this customer on social media right now.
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

  select * into v_comment from public.social_comment_events
   where company_id = _company_id and customer_id = _customer_id and private_reply_sent_at is null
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

-- A DM opens the journey in dialogue, like a website form or an e-mail.
create or replace function public.trg_journey_on_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_channel text;
begin
  if new.record_type is distinct from 'lead' then return new; end if;
  v_channel := coalesce(nullif(new.acquisition_source, ''), 'crm');
  v_stage := case
    when v_channel = 'research' then 'qualified'
    when v_channel in ('website_form', 'meta', 'meta_lead_ads', 'social_comment', 'social_dm', 'gmail', 'inbound') then 'responded'
    else 'discovered' end;
  perform public.journey_for_customer(new.company_id, new.id, v_channel, v_stage,
    case when (new.attribution ->> 'mission_id') ~ '^[0-9a-f-]{36}$' then (new.attribution ->> 'mission_id')::uuid end);
  return new;
end; $$;

-- Same journey moves as for e-mail: an answer wakes the closer, our reply counts as an attempt.
create or replace function public.trg_journey_on_social_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_journey public.sales_journeys;
begin
  if new.customer_id is null then return new; end if;
  select * into v_journey from public.sales_journeys where company_id = new.company_id and customer_id = new.customer_id;
  if not found then return new; end if;
  if new.direction = 'outbound' then
    update public.sales_journeys set last_outbound_at = now(), updated_at = now() where id = v_journey.id;
    perform public.journey_apply(v_journey.id, 'attempted', 'outreach.sent', 'ai', jsonb_build_object('ref', 'social:' || new.id));
  else
    if v_journey.stage = 'opted_out' then return new; end if;
    update public.sales_journeys set last_inbound_at = now(), updated_at = now() where id = v_journey.id;
    if public.journey_apply(v_journey.id, 'responded', 'customer.replied', 'customer', jsonb_build_object('ref', 'social:' || new.id)) is null then
      update public.sales_journeys set next_action = 'closer.reply', next_action_at = now(), blocked_reason = null, attempts = 0, updated_at = now()
       where id = v_journey.id and stage not in ('paid', 'refunded', 'lost', 'disqualified', 'opted_out');
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists zz_journey_on_social_message on public.social_messages;
create trigger zz_journey_on_social_message after insert on public.social_messages
  for each row execute function public.trg_journey_on_social_message();
