-- Reply to a new Meta lead within a minute: email and SMS to the person who just
-- filled in the form, to the address they typed there, and a task for the
-- salesperson. Off until a company turns it on. The reply answers their own inquiry, so it is service and not marketing,
-- and check_outreach is asked again right before sending. Each lead gets at most
-- one message per channel: when we cannot tell if a message left, it is never
-- sent again.

create table public.meta_followup_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  enabled boolean not null default false,
  email_enabled boolean not null default true,
  sms_enabled boolean not null default false,
  email_subject text not null default '' check (length(email_subject) <= 200),
  email_body text not null default '' check (length(email_body) <= 4000),
  sms_body text not null default '' check (length(sms_body) <= 320),
  booking_url text not null default '' check (booking_url = '' or (booking_url ~ '^https://[^[:space:]]+$' and length(booking_url) <= 500)),
  salesperson_id uuid,
  -- Who confirmed that the texts only answer the inquiry and promote nothing.
  service_only_by uuid,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table public.meta_followups (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  meta_lead_id text not null,
  channel text not null check (channel in ('email', 'sms')),
  -- What the person typed in the form. The CRM card may hold an older address.
  address text not null,
  name text,
  lead_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'blocked', 'unknown', 'cancelled')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_id text,
  reason text,
  created_at timestamptz not null default now(),
  unique (company_id, meta_lead_id, channel)
);
create index meta_followups_due on public.meta_followups (next_attempt_at) where status in ('pending', 'sending');
create index meta_followups_company on public.meta_followups (company_id, created_at desc);

alter table public.meta_followup_settings enable row level security;
alter table public.meta_followups enable row level security;
revoke all on public.meta_followup_settings, public.meta_followups from public, anon, authenticated;
grant all on public.meta_followup_settings, public.meta_followups to service_role;

create function public.meta_followup_value(p_raw jsonb, p_names text[])
returns text language sql immutable set search_path = public as $$
  select nullif(trim(f.value -> 'values' ->> 0), '')
    from jsonb_array_elements(case when jsonb_typeof(p_raw -> 'field_data') = 'array' then p_raw -> 'field_data' else '[]'::jsonb end) f
   where lower(f.value ->> 'name') = any (p_names)
   limit 1;
$$;

-- The identity row is written once per Meta lead and carries the submitted form.
create function public.meta_followup_on_lead() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s public.meta_followup_settings%rowtype;
  c public.customers%rowtype;
  v_lead_at timestamptz;
  v_email text;
  v_phone text;
  v_name text;
begin
  begin
    select * into s from public.meta_followup_settings where company_id = new.company_id and enabled;
    if not found then return null; end if;
    v_lead_at := coalesce((new.identity_data ->> 'created_time')::timestamptz, now());
    -- A lead fetched long after it was submitted (a sync) is not answered automatically.
    if v_lead_at < now() - interval '30 minutes' then return null; end if;
    select * into c from public.customers where company_id = new.company_id and id = new.entity_id;
    if not found then return null; end if;

    v_email := lower(public.meta_followup_value(new.identity_data, array['email', 'email_address']));
    if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' then v_email := null; end if;
    v_phone := public.normalize_phone_number(public.meta_followup_value(new.identity_data, array['phone_number', 'phone']));
    v_name := coalesce(public.meta_followup_value(new.identity_data, array['full_name', 'name', 'first_name']), c.name);

    begin
      if s.salesperson_id is not null and exists (select 1 from public.profiles
          where user_id = s.salesperson_id and company_id = new.company_id) then
        insert into public.tasks(company_id, title, description, priority, assigned_to, due_date, created_by)
        values (new.company_id, 'Ring til nyt Meta-lead: ' || v_name,
                concat_ws(' · ', v_phone, v_email), 'high', s.salesperson_id,
                (now() at time zone 'Europe/Copenhagen')::date, s.salesperson_id);
      end if;
    exception when others then
      raise warning 'meta_followup task: %', sqlerrm;
    end;

    if s.email_enabled and v_email is not null then
      insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence, expires_at)
      values (new.company_id, case when lower(trim(c.email)) = v_email then c.id end, v_email, 'email', 'inbound_inquiry',
              jsonb_build_object('meta_lead_id', new.external_entity_id), now() + interval '180 days');
      insert into public.meta_followups(company_id, customer_id, meta_lead_id, channel, address, name, lead_at)
      values (new.company_id, c.id, new.external_entity_id, 'email', v_email, v_name, v_lead_at)
      on conflict (company_id, meta_lead_id, channel) do nothing;
    end if;
    if s.sms_enabled and v_phone is not null then
      insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence, expires_at)
      values (new.company_id, case when c.normalized_phone = v_phone or v_email is null then c.id end, v_email, 'sms', 'inbound_inquiry',
              jsonb_build_object('meta_lead_id', new.external_entity_id), now() + interval '180 days');
      insert into public.meta_followups(company_id, customer_id, meta_lead_id, channel, address, name, lead_at)
      values (new.company_id, c.id, new.external_entity_id, 'sms', v_phone, v_name, v_lead_at)
      on conflict (company_id, meta_lead_id, channel) do nothing;
    end if;
  exception when others then
    -- Receiving the lead matters more than answering it.
    raise warning 'meta_followup_on_lead: %', sqlerrm;
  end;
  return null;
end; $$;

create trigger meta_followup_lead after insert on public.external_identities
  for each row when (new.provider = 'meta' and new.external_entity_type = 'lead')
  execute function public.meta_followup_on_lead();

-- Hands out one due message at a time, so the switch, opt-outs and the daily
-- limit are checked right before each send.
create function public.meta_followup_claim()
returns table (
  id uuid, company_id uuid, channel text, address text, name text,
  subject text, body text, booking_url text, salesperson_id uuid, sms_from text
) language plpgsql security definer set search_path = public as $$
declare
  r public.meta_followups%rowtype;
  s public.meta_followup_settings%rowtype;
  v_email text;
  v_check jsonb;
  v_reason text;
  v_from text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;

  -- A worker that never answered may have sent the message.
  update public.meta_followups f set status = 'unknown', reason = 'no_answer_from_sender'
   where f.status = 'sending' and f.claimed_at < now() - interval '5 minutes';

  for r in select * from public.meta_followups f
     where f.status = 'pending' and f.next_attempt_at <= now()
     order by f.created_at limit 50 for update skip locked
  loop
    select * into s from public.meta_followup_settings x where x.company_id = r.company_id;
    v_reason := null;
    v_from := null;

    if not coalesce(s.enabled, false) or (r.channel = 'email' and not s.email_enabled)
       or (r.channel = 'sms' and not s.sms_enabled) then
      update public.meta_followups f set status = 'cancelled', reason = 'switched_off' where f.id = r.id;
      continue;
    end if;
    -- Two workers must not both see room under the daily limit.
    perform pg_advisory_xact_lock(hashtextextended('meta-followup:' || r.company_id::text || r.channel, 0));
    if r.created_at < now() - interval '2 hours' then
      v_reason := 'too_late';
    else
      if r.channel = 'email' then
        v_email := r.address;
      else
        select c.email into v_email from public.customers c where c.id = r.customer_id and c.company_id = r.company_id;
      end if;
      v_check := public.check_outreach(r.company_id, r.channel, v_email, 'service', r.customer_id);
      if not coalesce((v_check ->> 'allowed')::boolean, false) then
        v_reason := coalesce(v_check ->> 'reason', 'check_failed');
      elsif (select count(*) from public.meta_followups f where f.company_id = r.company_id and f.channel = r.channel
              and f.claimed_at > now() - interval '24 hours') >= (case when r.channel = 'sms' then 100 else 300 end) then
        v_reason := 'daily_limit';
      elsif r.channel = 'sms' then
        -- Only a number this company actually bought through us may be the sender.
        select p.phone_number into v_from from public.phone_provisions p
          join public.phone_purchases b on b.twilio_sid = p.twilio_sid and b.company_id = p.company_id and b.status = 'completed'
         where p.company_id = r.company_id order by p.created_at limit 1;
        if v_from is null then v_reason := 'no_sms_number'; end if;
      end if;
    end if;

    if v_reason is not null then
      update public.meta_followups f set status = 'blocked', reason = v_reason where f.id = r.id;
      continue;
    end if;

    update public.meta_followups f set status = 'sending', claimed_at = now(), attempts = f.attempts + 1 where f.id = r.id;
    id := r.id; company_id := r.company_id; channel := r.channel;
    address := r.address; name := r.name;
    subject := s.email_subject;
    body := case when r.channel = 'email' then s.email_body else s.sms_body end;
    booking_url := s.booking_url; salesperson_id := s.salesperson_id; sms_from := v_from;
    return next;
    return;
  end loop;
end; $$;

-- retry is only for failures that happened before anything could have been sent.
create function public.meta_followup_finish(p_id uuid, p_outcome text, p_provider_id text default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if p_outcome not in ('sent', 'retry', 'failed', 'unknown') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  update public.meta_followups f set
    status = case when p_outcome = 'retry' then case when f.attempts >= 3 then 'failed' else 'pending' end else p_outcome end,
    next_attempt_at = now() + interval '1 minute' * f.attempts,
    sent_at = case when p_outcome = 'sent' then now() end,
    provider_id = p_provider_id,
    reason = left(p_reason, 200)
  where f.id = p_id and f.status = 'sending';
end; $$;

create function public.save_meta_followup(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_user_company_id(auth.uid());
  v_seller uuid := nullif(p ->> 'salesperson_id', '')::uuid;
  v_on boolean := coalesce((p ->> 'enabled')::boolean, false);
  v_email boolean := coalesce((p ->> 'email_enabled')::boolean, false);
  v_sms boolean := coalesce((p ->> 'sms_enabled')::boolean, false);
begin
  if v_company is null or not (public.is_company_admin(auth.uid()) or public.has_role(auth.uid(), 'owner')) then
    raise exception 'Only an owner or admin can change automatic replies' using errcode = '42501';
  end if;
  if v_seller is not null and not exists (select 1 from public.profiles where user_id = v_seller and company_id = v_company) then
    raise exception 'Salesperson not found' using errcode = 'P0002';
  end if;
  if v_on and not (v_email or v_sms or v_seller is not null) then
    raise exception 'NOTHING_TO_DO' using errcode = '22023';
  end if;
  if v_on and v_email and (v_seller is null or trim(coalesce(p ->> 'email_subject', '')) = '' or trim(coalesce(p ->> 'email_body', '')) = '') then
    raise exception 'EMAIL_INCOMPLETE' using errcode = '22023';
  end if;
  if v_on and v_sms and trim(coalesce(p ->> 'sms_body', '')) = '' then
    raise exception 'SMS_INCOMPLETE' using errcode = '22023';
  end if;

  if v_on and (v_email or v_sms) and not coalesce((p ->> 'service_only')::boolean, false) then
    raise exception 'CONFIRM_SERVICE_ONLY' using errcode = '22023';
  end if;

  insert into public.meta_followup_settings as s (company_id, enabled, email_enabled, sms_enabled, email_subject,
    email_body, sms_body, booking_url, salesperson_id, service_only_by, updated_by)
  values (v_company, v_on, v_email, v_sms, coalesce(p ->> 'email_subject', ''), coalesce(p ->> 'email_body', ''),
    coalesce(p ->> 'sms_body', ''), trim(coalesce(p ->> 'booking_url', '')), v_seller,
    case when coalesce((p ->> 'service_only')::boolean, false) then auth.uid() end, auth.uid())
  on conflict (company_id) do update set enabled = excluded.enabled, email_enabled = excluded.email_enabled,
    sms_enabled = excluded.sms_enabled, email_subject = excluded.email_subject, email_body = excluded.email_body,
    sms_body = excluded.sms_body, booking_url = excluded.booking_url, salesperson_id = excluded.salesperson_id,
    service_only_by = excluded.service_only_by, updated_by = excluded.updated_by, updated_at = now();

  if not v_on then
    update public.meta_followups set status = 'cancelled', reason = 'switched_off'
     where company_id = v_company and status = 'pending';
  end if;
end; $$;

-- Settings, who can send, and how fast the last 90 days of leads were answered.
create function public.get_meta_followup()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not (public.is_company_admin(auth.uid()) or public.has_role(auth.uid(), 'owner')) then
    raise exception 'Only an owner or admin can see automatic replies' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'settings', (select (to_jsonb(s) - 'company_id' - 'updated_by' - 'service_only_by')
        || jsonb_build_object('service_only', s.service_only_by is not null) from public.meta_followup_settings s where s.company_id = v_company),
    'people', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id,
        'name', coalesce(nullif(p.full_name, ''), p.email),
        'gmail', exists (select 1 from public.email_accounts a where a.company_id = v_company and a.user_id = p.user_id
          and a.provider = 'gmail' and a.status = 'connected')) order by p.full_name)
      from public.profiles p where p.company_id = v_company and not public.user_is_deactivated(p.user_id)), '[]'::jsonb),
    'has_sms_number', exists (select 1 from public.phone_provisions p
      join public.phone_purchases b on b.twilio_sid = p.twilio_sid and b.company_id = p.company_id and b.status = 'completed'
      where p.company_id = v_company),
    'stats', (with recent as (
        select f.meta_lead_id, f.customer_id, f.status, extract(epoch from f.sent_at - f.lead_at) as seconds
          from public.meta_followups f where f.company_id = v_company and f.created_at > now() - interval '90 days'),
      leads as (
        select r.meta_lead_id, r.customer_id, min(r.seconds) filter (where r.status = 'sent') as first_seconds
          from recent r group by r.meta_lead_id, r.customer_id),
      judged as (
        select l.first_seconds, exists (select 1 from public.customers c join public.deals d
            on d.company_id = v_company and d.stage = 'won' and (d.id = c.converted_deal_id or d.customer_id = c.id)
           where c.id = l.customer_id) as won
          from leads l)
      select jsonb_build_object(
        'leads', count(*),
        'answered', count(first_seconds),
        'within_minute', count(*) filter (where first_seconds <= 60),
        'median_seconds', percentile_cont(0.5) within group (order by first_seconds),
        'p90_seconds', percentile_cont(0.9) within group (order by first_seconds),
        'fast_won', count(*) filter (where first_seconds <= 60 and won),
        'slow', count(*) filter (where first_seconds > 60 or first_seconds is null),
        'slow_won', count(*) filter (where (first_seconds > 60 or first_seconds is null) and won))
      from judged),
    'problems', coalesce((select jsonb_agg(x) from (
        select f.channel, f.status, f.reason, f.created_at, c.name from public.meta_followups f
          join public.customers c on c.id = f.customer_id
         where f.company_id = v_company and f.status in ('failed', 'blocked', 'unknown')
         order by f.created_at desc limit 10) x), '[]'::jsonb)
  );
end; $$;

revoke all on function public.meta_followup_value(jsonb, text[]), public.meta_followup_on_lead(), public.meta_followup_claim(),
  public.meta_followup_finish(uuid, text, text, text), public.save_meta_followup(jsonb), public.get_meta_followup()
  from public, anon, authenticated;
grant execute on function public.meta_followup_claim(), public.meta_followup_finish(uuid, text, text, text) to service_role;
grant execute on function public.save_meta_followup(jsonb), public.get_meta_followup() to authenticated;
