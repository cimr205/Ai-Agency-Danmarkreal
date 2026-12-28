-- Inbound website forms: a public endpoint (edge function inbound-form)
-- receives a submission, and this RPC stores it durably before anything else
-- happens. The tenant comes from the form's server-side public key and its
-- allowed origins, never from a company_id sent by the browser. Every
-- submission is kept as a receipt (accepted, rejected as spam, rate limited)
-- with the consent version the visitor saw. Leads go into the existing CRM
-- table (customers), deduplicated on the normalised email only.
--
-- Rollback: drop functions ingest_web_form_submission, set_inbound_form_active,
-- create_inbound_form, mark_inbound_first_action; drop tables
-- inbound_submissions, inbound_forms.

create table if not exists public.inbound_forms (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  public_key text not null unique check (public_key ~ '^frm_[A-Za-z0-9_-]{24,64}$'),
  name text not null check (length(trim(name)) between 2 and 120),
  allowed_origins text[] not null default '{}',
  consent_version text not null check (length(consent_version) between 1 and 40),
  consent_text text not null check (length(consent_text) between 10 and 2000),
  marketing_consent_text text check (marketing_consent_text is null or length(marketing_consent_text) between 10 and 2000),
  active boolean not null default true,
  max_per_hour integer not null default 200 check (max_per_hour between 1 and 10000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inbound_forms_company_idx on public.inbound_forms(company_id);

create table if not exists public.inbound_submissions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  form_id uuid not null references public.inbound_forms(id) on delete cascade,
  submission_key text not null check (length(submission_key) between 8 and 128),
  status text not null check (status in ('accepted', 'rejected_spam', 'rate_limited', 'invalid')),
  reason text,
  origin text,
  ip_hash text,
  fields jsonb not null default '{}'::jsonb,
  consent jsonb not null default '{}'::jsonb,
  customer_id uuid references public.customers(id) on delete set null,
  event_id uuid references public.workspace_events(id) on delete set null,
  received_at timestamptz not null default clock_timestamp(),
  stored_at timestamptz not null default clock_timestamp(),
  first_action_at timestamptz,
  first_action text,
  unique (form_id, submission_key)
);
create index if not exists inbound_submissions_company_idx on public.inbound_submissions(company_id, received_at desc);
create index if not exists inbound_submissions_rate_idx on public.inbound_submissions(form_id, ip_hash, received_at desc);

alter table public.inbound_forms enable row level security;
alter table public.inbound_submissions enable row level security;
drop policy if exists "Members view inbound forms" on public.inbound_forms;
create policy "Members view inbound forms" on public.inbound_forms
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Members view inbound submissions" on public.inbound_submissions;
create policy "Members view inbound submissions" on public.inbound_submissions
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.inbound_forms from anon, authenticated;
revoke insert, update, delete on public.inbound_submissions from anon, authenticated;
revoke all on public.inbound_forms from anon;
revoke all on public.inbound_submissions from anon;

create or replace function public.create_inbound_form(
  _name text, _allowed_origins text[], _consent_version text, _consent_text text, _marketing_consent_text text default null
) returns public.inbound_forms
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_company uuid := public.get_user_company_id(v_user);
  v_row public.inbound_forms;
  v_origins text[];
begin
  if auth.role() <> 'authenticated' or v_company is null
     or not (public.has_role(v_user, 'owner') or public.is_company_admin(v_user)) then
    raise exception 'Only an owner or admin can create a form' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct lower(rtrim(trim(o), '/'))), '{}') into v_origins
    from unnest(coalesce(_allowed_origins, '{}')) o where lower(trim(o)) ~ '^https://[a-z0-9.-]+(:[0-9]+)?/?$';
  if coalesce(array_length(v_origins, 1), 0) = 0 then
    raise exception 'Add at least one https origin for the website' using errcode = '22023';
  end if;
  insert into public.inbound_forms(company_id, public_key, name, allowed_origins, consent_version, consent_text, marketing_consent_text, created_by)
  values (v_company, 'frm_' || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_'), trim(_name), v_origins,
          trim(_consent_version), trim(_consent_text), nullif(trim(_marketing_consent_text), ''), v_user)
  returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.create_inbound_form(text,text[],text,text,text) from public, anon;
grant execute on function public.create_inbound_form(text,text[],text,text,text) to authenticated;

create or replace function public.set_inbound_form_active(_form_id uuid, _active boolean)
returns public.inbound_forms
language plpgsql security definer set search_path = public as $$
declare v_row public.inbound_forms;
begin
  if auth.role() <> 'authenticated' or not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can change a form' using errcode = '42501';
  end if;
  update public.inbound_forms set active = _active, updated_at = now()
    where id = _form_id and company_id = public.get_user_company_id(auth.uid()) returning * into v_row;
  if not found then raise exception 'Form not found' using errcode = 'P0002'; end if;
  return v_row;
end; $$;
revoke all on function public.set_inbound_form_active(uuid,boolean) from public, anon;
grant execute on function public.set_inbound_form_active(uuid,boolean) to authenticated;

-- Stores a submission. Returns
-- {status, submission_id, customer_id, event_id, duplicate, company_id, contact_allowed, marketing_consent}
-- status: accepted | rejected_spam | rate_limited | invalid | unknown_form | origin_not_allowed
create or replace function public.ingest_web_form_submission(
  _public_key text,
  _origin text,
  _ip_hash text,
  _submission_key text,
  _fields jsonb,
  _consent jsonb,
  _honeypot text default null,
  _elapsed_ms integer default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_form public.inbound_forms;
  v_existing public.inbound_submissions;
  v_sub_id uuid;
  v_email text := lower(trim(coalesce(_fields ->> 'email', '')));
  v_name text := left(trim(coalesce(_fields ->> 'name', '')), 200);
  v_phone text := left(trim(coalesce(_fields ->> 'phone', '')), 40);
  v_message text := left(trim(coalesce(_fields ->> 'message', '')), 4000);
  v_company_name text := left(trim(coalesce(_fields ->> 'company', '')), 200);
  v_consent_given boolean := coalesce((_consent ->> 'contact')::boolean, false);
  v_marketing boolean := coalesce((_consent ->> 'marketing')::boolean, false);
  v_status text := 'accepted';
  v_reason text;
  v_customer uuid;
  v_event uuid;
  v_clean jsonb;
  v_consent jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_form from public.inbound_forms where public_key = _public_key and active;
  if not found then
    return jsonb_build_object('status', 'unknown_form');
  end if;
  if not (lower(rtrim(coalesce(_origin, ''), '/')) = any(v_form.allowed_origins)) then
    return jsonb_build_object('status', 'origin_not_allowed');
  end if;

  -- Replays of the same submission return the stored outcome.
  select * into v_existing from public.inbound_submissions where form_id = v_form.id and submission_key = _submission_key;
  if found then
    return jsonb_build_object('status', v_existing.status, 'submission_id', v_existing.id, 'customer_id', v_existing.customer_id,
      'event_id', v_existing.event_id, 'duplicate', true, 'company_id', v_form.company_id);
  end if;

  if nullif(trim(coalesce(_honeypot, '')), '') is not null or (_elapsed_ms is not null and _elapsed_ms < 1500) then
    v_status := 'rejected_spam'; v_reason := case when nullif(trim(coalesce(_honeypot, '')), '') is not null then 'honeypot' else 'too_fast' end;
  elsif (select count(*) from public.inbound_submissions where form_id = v_form.id and ip_hash = _ip_hash
           and received_at > now() - interval '10 minutes') >= 5
     or (select count(*) from public.inbound_submissions where form_id = v_form.id and received_at > now() - interval '1 hour') >= v_form.max_per_hour then
    v_status := 'rate_limited'; v_reason := 'too_many_submissions';
  elsif v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254 or length(v_name) < 1 then
    v_status := 'invalid'; v_reason := 'name_and_valid_email_required';
  elsif not v_consent_given then
    v_status := 'invalid'; v_reason := 'contact_consent_missing';
  end if;

  v_clean := jsonb_strip_nulls(jsonb_build_object('name', nullif(v_name, ''), 'email', nullif(v_email, ''), 'phone', nullif(v_phone, ''),
    'company', nullif(v_company_name, ''), 'message', nullif(v_message, ''),
    'page', left(_fields ->> 'page', 500), 'utm', _fields -> 'utm'));
  v_consent := jsonb_build_object('contact', v_consent_given, 'marketing', v_marketing, 'version', v_form.consent_version,
    'text_hash', encode(extensions.digest(v_form.consent_text, 'sha256'), 'hex'), 'at', now());

  if v_status <> 'accepted' then
    insert into public.inbound_submissions(company_id, form_id, submission_key, status, reason, origin, ip_hash, fields, consent)
      values (v_form.company_id, v_form.id, _submission_key, v_status, v_reason, _origin, _ip_hash,
              case when v_status = 'rejected_spam' then '{}'::jsonb else v_clean end, v_consent)
      on conflict (form_id, submission_key) do nothing
      returning id into v_sub_id;
    return jsonb_build_object('status', v_status, 'reason', v_reason, 'submission_id', v_sub_id, 'company_id', v_form.company_id);
  end if;

  -- Same person by normalised email only; never merge on name.
  select id into v_customer from public.customers
    where company_id = v_form.company_id and normalized_email = v_email
    order by (record_type = 'customer') desc, created_at desc limit 1;
  if v_customer is null then
    insert into public.customers(company_id, name, email, phone, company_name, record_type, status,
                                 acquisition_source, acquisition_detail, lead_source, attribution, notes)
    values (v_form.company_id, v_name, v_email, nullif(v_phone, ''), nullif(v_company_name, ''), 'lead', 'new',
            'website_form', v_form.name, 'website_form',
            jsonb_build_object('form_id', v_form.id, 'page', _fields ->> 'page', 'utm', _fields -> 'utm'),
            nullif(v_message, ''))
    returning id into v_customer;
  end if;

  insert into public.inbound_submissions(company_id, form_id, submission_key, status, origin, ip_hash, fields, consent, customer_id)
    values (v_form.company_id, v_form.id, _submission_key, 'accepted', _origin, _ip_hash, v_clean, v_consent, v_customer)
    returning id into v_sub_id;

  v_event := public.emit_workspace_event(
    v_form.company_id, 'lead.inbound', 'website-form', 'customer', v_customer::text,
    jsonb_build_object('submission_id', v_sub_id, 'form_id', v_form.id, 'channel', 'website_form',
                       'contact_allowed', true, 'marketing_consent', v_marketing),
    null, 'web-form:' || v_form.id || ':' || _submission_key, null, null, null, 1, now());
  update public.inbound_submissions set event_id = v_event where id = v_sub_id;

  return jsonb_build_object('status', 'accepted', 'submission_id', v_sub_id, 'customer_id', v_customer, 'event_id', v_event,
    'duplicate', false, 'company_id', v_form.company_id, 'contact_allowed', true, 'marketing_consent', v_marketing);
end; $$;
revoke all on function public.ingest_web_form_submission(text,text,text,text,jsonb,jsonb,text,integer) from public, anon, authenticated;
grant execute on function public.ingest_web_form_submission(text,text,text,text,jsonb,jsonb,text,integer) to service_role;

-- Latency evidence: the first safe action after receipt (e.g. receipt email
-- queued). Only the first call counts.
create or replace function public.mark_inbound_first_action(_submission_id uuid, _company_id uuid, _action text)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare v_at timestamptz;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  update public.inbound_submissions set first_action_at = clock_timestamp(), first_action = left(_action, 80)
    where id = _submission_id and company_id = _company_id and first_action_at is null
    returning first_action_at into v_at;
  return v_at;
end; $$;
revoke all on function public.mark_inbound_first_action(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.mark_inbound_first_action(uuid,uuid,text) to service_role;
