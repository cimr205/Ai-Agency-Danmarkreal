-- Outreach compliance. Before the AI contacts anyone, the server checks the
-- contact basis for that person, channel and purpose. In Denmark electronic
-- marketing (email, SMS) needs prior consent, also towards businesses
-- (markedsføringsloven § 10); the soft opt-in for own similar products to
-- existing customers is the only exception. A reply to someone's own inquiry
-- is service, not marketing. Unsubscribes and bounces block everything.
-- None of this can be lifted by an AI permission or a UI toggle.
--
-- Rollback: drop trigger inbound_submission_contact_basis on inbound_submissions;
-- drop trigger inbound_email_contact_basis on emails; drop functions
-- check_outreach, record_contact_basis, withdraw_contact_basis,
-- trg_inbound_submission_contact_basis, trg_inbound_email_contact_basis;
-- drop table contact_bases.

create table if not exists public.contact_bases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  normalized_email text check (normalized_email is null or normalized_email ~ '^[^@\s]+@[^@\s]+$'),
  channel text not null check (channel in ('email', 'sms', 'phone', 'dm', 'letter')),
  basis text not null check (basis in ('marketing_consent', 'inbound_inquiry', 'existing_customer')),
  evidence jsonb not null default '{}'::jsonb,
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_reason text,
  created_at timestamptz not null default now(),
  check (normalized_email is not null or customer_id is not null)
);
create index if not exists contact_bases_lookup_idx on public.contact_bases(company_id, normalized_email, channel) where withdrawn_at is null;

alter table public.contact_bases enable row level security;
drop policy if exists "Members view contact bases" on public.contact_bases;
create policy "Members view contact bases" on public.contact_bases
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.contact_bases from anon, authenticated;
revoke all on public.contact_bases from anon;

create or replace function public.record_contact_basis(
  _company_id uuid, _email text, _channel text, _basis text, _evidence jsonb,
  _customer_id uuid default null, _expires_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_email text := nullif(lower(trim(coalesce(_email, ''))), '');
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if coalesce(_evidence, '{}'::jsonb) = '{}'::jsonb then
    raise exception 'A contact basis needs evidence' using errcode = '22023';
  end if;
  insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence, expires_at)
  values (_company_id, _customer_id, v_email, _channel, _basis, _evidence, _expires_at)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_contact_basis(uuid,text,text,text,jsonb,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.record_contact_basis(uuid,text,text,text,jsonb,uuid,timestamptz) to service_role;

-- Withdrawal by the person (unsubscribe link, reply "stop") or by staff.
create or replace function public.withdraw_contact_basis(_company_id uuid, _email text, _reason text)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer; v_email text := lower(trim(coalesce(_email, '')));
begin
  if not (auth.role() = 'service_role'
          or (auth.role() = 'authenticated' and public.get_user_company_id(auth.uid()) = _company_id)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.contact_bases set withdrawn_at = now(), withdrawn_reason = left(coalesce(_reason, 'withdrawn'), 200)
   where company_id = _company_id and normalized_email = v_email and withdrawn_at is null;
  get diagnostics v_n = row_count;
  insert into public.email_suppression_list(company_id, email, reason, source)
  values (_company_id, v_email, 'unsubscribe', 'withdraw_contact_basis')
  on conflict (company_id, normalized_email) do nothing;
  return v_n;
end; $$;
revoke all on function public.withdraw_contact_basis(uuid,text,text) from public, anon;
grant execute on function public.withdraw_contact_basis(uuid,text,text) to authenticated, service_role;

-- {allowed, reason, basis, requires_opt_out, alternatives}
-- purpose: 'marketing' (anything that promotes) or 'service' (answering the person).
create or replace function public.check_outreach(
  _company_id uuid, _channel text, _email text, _purpose text, _customer_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_email text := nullif(lower(trim(coalesce(_email, ''))), '');
  v_customer public.customers;
  v_basis text;
  v_suppressed text;
begin
  if not (auth.role() = 'service_role'
          or (auth.role() = 'authenticated' and public.get_user_company_id(auth.uid()) = _company_id)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if _channel not in ('email', 'sms', 'phone', 'dm', 'letter') or _purpose not in ('marketing', 'service') then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  end if;

  if v_email is not null then
    select reason into v_suppressed from public.email_suppression_list
     where company_id = _company_id and normalized_email = v_email limit 1;
    if v_suppressed is not null then
      return jsonb_build_object('allowed', false, 'reason', 'suppressed_' || v_suppressed);
    end if;
  end if;

  if _customer_id is not null then
    select * into v_customer from public.customers where id = _customer_id and company_id = _company_id;
  elsif v_email is not null then
    select * into v_customer from public.customers where company_id = _company_id and normalized_email = v_email
     order by (record_type = 'customer') desc limit 1;
  end if;

  select b.basis into v_basis from public.contact_bases b
   where b.company_id = _company_id and b.withdrawn_at is null and (b.expires_at is null or b.expires_at > now())
     and b.channel = case when _channel = 'dm' then 'dm' else _channel end
     and ((v_email is not null and b.normalized_email = v_email) or (v_customer.id is not null and b.customer_id = v_customer.id))
     and (_purpose = 'service' or b.basis in ('marketing_consent', 'existing_customer'))
   order by case b.basis when 'marketing_consent' then 1 when 'existing_customer' then 2 else 3 end
   limit 1;

  if _channel in ('email', 'sms', 'dm') then
    if v_basis is not null then
      return jsonb_build_object('allowed', true, 'reason', 'basis_' || v_basis, 'basis', v_basis,
        'requires_opt_out', _purpose = 'marketing');
    end if;
    if _purpose = 'marketing' and v_customer.record_type = 'customer' and _channel in ('email', 'sms') then
      -- Soft opt-in: own similar products to an existing customer, with an easy opt-out.
      return jsonb_build_object('allowed', true, 'reason', 'existing_customer_soft_opt_in', 'basis', 'existing_customer',
        'requires_opt_out', true);
    end if;
    return jsonb_build_object('allowed', false,
      'reason', case when _purpose = 'marketing' then 'no_marketing_consent' else 'no_contact_basis' end,
      'alternatives', case when _channel = 'dm' then '["reply_publicly","inbound_content"]'::jsonb
                           else '["phone_call_to_business","letter","inbound_content","public_tender_reply"]'::jsonb end);
  end if;

  if _channel = 'phone' then
    if 'reklamebeskyttet' = any(coalesce(v_customer.tags, '{}')) and _purpose = 'marketing' and v_basis is null then
      return jsonb_build_object('allowed', false, 'reason', 'advertising_protected', 'alternatives', '["letter","inbound_content"]'::jsonb);
    end if;
    return jsonb_build_object('allowed', true, 'reason', coalesce('basis_' || v_basis, 'business_phone_allowed'), 'basis', v_basis);
  end if;

  return jsonb_build_object('allowed', true, 'reason', 'letter_allowed', 'basis', v_basis);
end; $$;
revoke all on function public.check_outreach(uuid,text,text,text,uuid) from public, anon;
grant execute on function public.check_outreach(uuid,text,text,text,uuid) to authenticated, service_role;

-- A website inquiry gives a service basis; ticking marketing consent gives a
-- marketing basis. Both carry the submission as evidence.
create or replace function public.trg_inbound_submission_contact_basis()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'accepted' and (new.fields ->> 'email') is not null then
    insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence, expires_at)
    values (new.company_id, new.customer_id, lower(new.fields ->> 'email'), 'email', 'inbound_inquiry',
            jsonb_build_object('submission_id', new.id, 'consent', new.consent), now() + interval '180 days');
    if coalesce((new.consent ->> 'marketing')::boolean, false) then
      insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence)
      values (new.company_id, new.customer_id, lower(new.fields ->> 'email'), 'email', 'marketing_consent',
              jsonb_build_object('submission_id', new.id, 'consent', new.consent));
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists inbound_submission_contact_basis on public.inbound_submissions;
create trigger inbound_submission_contact_basis after insert on public.inbound_submissions
  for each row execute function public.trg_inbound_submission_contact_basis();

-- An email someone sends us lets us answer that person (service only).
-- A reply that says stop or unsubscribe withdraws every basis at once; this
-- is a rule, not a model judgement, and needs no approval.
create or replace function public.trg_inbound_email_contact_basis()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_newest text;
begin
  if new.direction <> 'inbound' or coalesce(new.from_address, '') !~ '^[^@\s]+@[^@\s]+$' then
    return new;
  end if;
  v_newest := lower(coalesce(new.subject, '') || E'\n' ||
    regexp_replace(split_part(coalesce(new.body_text, ''), E'\n>', 1), E'\n\\s*(den|on)\\s[^\n]*(skrev|wrote)[^\n]*:\\s*\n.*$', '', 'is'));
  if v_newest ~ '(^|\n)\s*stop\s*[.!]?\s*(\n|$)'
     or v_newest ~ '(afmeld|frameld|unsubscribe|fjern mig|slet mig|ikke kontakte mig|stop med at skrive|ønsker ikke flere)' then
    update public.contact_bases set withdrawn_at = now(), withdrawn_reason = 'reply_unsubscribe'
     where company_id = new.company_id and normalized_email = lower(trim(new.from_address)) and withdrawn_at is null;
    insert into public.email_suppression_list(company_id, email, reason, source, source_event_id)
    values (new.company_id, lower(trim(new.from_address)), 'unsubscribe', 'reply', new.id::text)
    on conflict (company_id, normalized_email) do nothing;
    return new;
  end if;
  insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence, expires_at)
  values (new.company_id, new.customer_id, lower(trim(new.from_address)), 'email', 'inbound_inquiry',
          jsonb_build_object('email_id', new.id, 'thread_id', new.thread_id), now() + interval '180 days');
  return new;
end; $$;
drop trigger if exists inbound_email_contact_basis on public.emails;
create trigger inbound_email_contact_basis after insert on public.emails
  for each row execute function public.trg_inbound_email_contact_basis();
