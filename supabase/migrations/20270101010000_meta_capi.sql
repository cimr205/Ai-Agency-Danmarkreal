-- Conversions API for CRM: tell Meta which of its own leads became qualified, won
-- or paying. Off until a company turns it on. The CRM write only queues a row;
-- meta-capi-drain sends it later, so Meta being down never blocks a sale.
-- Nothing is replayed from before the switch was turned on.

create table public.meta_capi_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  enabled boolean not null default false,
  dataset_id text not null check (dataset_id ~ '^[0-9]{5,32}$'),
  token_ciphertext text not null,
  token_iv text not null,
  consent_by uuid not null,
  consent_at timestamptz not null default now(),
  consent_version text not null,
  paused_reason text,
  last_sent_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.meta_capi_outbox (
  id uuid primary key default gen_random_uuid(), -- sent as event_id, so a retry is not counted twice
  company_id uuid not null references public.companies(id) on delete cascade,
  lead_id uuid not null references public.customers(id) on delete cascade,
  meta_lead_id text not null,
  event_name text not null check (event_name in ('QualifiedLead', 'Won', 'Paid')),
  occurred_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_until timestamptz,
  sent_at timestamptz,
  last_error text,
  trace_id text,
  unique (company_id, meta_lead_id, event_name)
);
create index meta_capi_outbox_due on public.meta_capi_outbox (next_attempt_at) where status in ('pending', 'sending');

-- The token must never reach a browser: no client role gets any access.
alter table public.meta_capi_settings enable row level security;
alter table public.meta_capi_outbox enable row level security;
revoke all on public.meta_capi_settings, public.meta_capi_outbox from public, anon, authenticated;
grant all on public.meta_capi_settings, public.meta_capi_outbox to service_role;

-- Queue one stage for one lead. Silently does nothing for companies that have not
-- opted in and for contacts that did not come from a Meta lead form.
create function public.meta_capi_enqueue(p_company_id uuid, p_contact_id uuid, p_event text)
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Held until commit: a dataset change or switch-off waits, then cancels this row too.
  perform 1 from public.meta_capi_settings where company_id = p_company_id and enabled for share;
  if not found then return; end if;
  insert into public.meta_capi_outbox (company_id, lead_id, meta_lead_id, event_name)
  select p_company_id, i.entity_id, i.external_entity_id, p_event
    from public.external_identities i
    join public.customers c on c.id = i.entity_id and c.company_id = p_company_id
   where i.company_id = p_company_id and i.provider = 'meta'
     and i.external_entity_type = 'lead' and i.entity_id = p_contact_id
   order by i.first_seen_at desc limit 1
  on conflict (company_id, meta_lead_id, event_name) do nothing;
end; $$;

-- The lead behind a customer row or a deal. A lead that was converted points to
-- both; an unconverted contact stands for itself.
create function public.meta_capi_lead_for(p_company_id uuid, p_deal_id uuid, p_customer_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from public.customers where company_id = p_company_id and converted_deal_id = p_deal_id
      order by converted_at desc nulls last limit 1),
    (select c.id from public.customers c where c.company_id = p_company_id and c.id = p_customer_id
        and exists (select 1 from public.external_identities i where i.company_id = p_company_id and i.provider = 'meta'
          and i.external_entity_type = 'lead' and i.entity_id = c.id)),
    (select id from public.customers where company_id = p_company_id and converted_customer_id = p_customer_id
      order by converted_at desc nulls last limit 1)
  );
$$;

create function public.meta_capi_on_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_lead uuid; v_deal uuid; v_quote_lead uuid;
begin
  begin
    if tg_table_name = 'customers' then
      if new.status::text = 'qualified' and old.status::text is distinct from 'qualified' then
        perform public.meta_capi_enqueue(new.company_id, new.id, 'QualifiedLead');
      end if;
      -- Conversion writes the link after the deal, which may have been created as won.
      if new.converted_deal_id is distinct from old.converted_deal_id and exists (select 1 from public.deals
          where id = new.converted_deal_id and company_id = new.company_id and stage = 'won') then
        perform public.meta_capi_enqueue(new.company_id, new.id, 'Won');
      end if;
    elsif tg_table_name = 'deals' then
      if new.stage = 'won' and (tg_op = 'INSERT' or old.stage is distinct from 'won') then
        v_lead := public.meta_capi_lead_for(new.company_id, new.id, new.customer_id);
        perform public.meta_capi_enqueue(new.company_id, v_lead, 'Won');
      end if;
    elsif new.status::text = 'paid' and (tg_op = 'INSERT' or old.status::text is distinct from 'paid') then
      select lead_id, deal_id into v_quote_lead, v_deal from public.quotes
        where id = new.quote_id and company_id = new.company_id;
      v_lead := coalesce(v_quote_lead, public.meta_capi_lead_for(new.company_id, v_deal, new.customer_id));
      perform public.meta_capi_enqueue(new.company_id, v_lead, 'Paid');
    end if;
  exception when others then
    -- Reporting to Meta is never worth losing the CRM write.
    raise warning 'meta_capi_on_change: %', sqlerrm;
  end;
  return null;
end; $$;

create trigger meta_capi_qualified after update of status, converted_deal_id on public.customers
  for each row execute function public.meta_capi_on_change();
create trigger meta_capi_won after insert or update of stage on public.deals
  for each row execute function public.meta_capi_on_change();
create trigger meta_capi_paid after insert or update of status on public.invoices
  for each row execute function public.meta_capi_on_change();

-- Save the connection in one step. A new dataset must not receive what was queued
-- for the old one; turning it off drops what has not been sent.
create function public.meta_capi_configure(
  p_company_id uuid, p_user_id uuid, p_dataset_id text,
  p_token_ciphertext text, p_token_iv text, p_enabled boolean, p_consent_version text
) returns void language plpgsql security definer set search_path = public as $$
declare v_old public.meta_capi_settings%rowtype;
begin
  select * into v_old from public.meta_capi_settings where company_id = p_company_id for update;
  if v_old.company_id is null and p_token_ciphertext is null then
    raise exception 'TOKEN_REQUIRED' using errcode = '22023';
  end if;
  insert into public.meta_capi_settings as s
    (company_id, enabled, dataset_id, token_ciphertext, token_iv, consent_by, consent_at, consent_version)
  values (p_company_id, p_enabled, p_dataset_id,
    coalesce(p_token_ciphertext, v_old.token_ciphertext), coalesce(p_token_iv, v_old.token_iv),
    p_user_id, now(), p_consent_version)
  on conflict (company_id) do update set
    enabled = excluded.enabled, dataset_id = excluded.dataset_id,
    token_ciphertext = excluded.token_ciphertext, token_iv = excluded.token_iv,
    consent_by = excluded.consent_by, consent_at = excluded.consent_at, consent_version = excluded.consent_version,
    paused_reason = null, updated_at = now();
  if not p_enabled or (v_old.company_id is not null and v_old.dataset_id <> p_dataset_id) then
    update public.meta_capi_outbox set status = 'cancelled', lease_owner = null, lease_until = null
     where company_id = p_company_id and status in ('pending', 'sending');
  end if;
end; $$;

create function public.meta_capi_claim(p_worker text, p_limit integer default 25)
returns table (
  id uuid, meta_lead_id text, event_name text, occurred_at timestamptz, email text, phone text
) language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  -- Meta refuses events older than seven days.
  update public.meta_capi_outbox set status = 'failed', last_error = 'expired', lease_owner = null, lease_until = null
   where status in ('pending', 'sending') and occurred_at < now() - interval '6 days 23 hours';
  return query
  with due as (
    select o.id from public.meta_capi_outbox o
      join public.meta_capi_settings s on s.company_id = o.company_id and s.enabled and s.paused_reason is null
     where (o.status = 'pending' and o.next_attempt_at <= now())
        or (o.status = 'sending' and o.lease_until < now())
     order by o.next_attempt_at
     limit greatest(1, least(p_limit, 100))
     for update of o skip locked
  ), claimed as (
    update public.meta_capi_outbox o set status = 'sending', attempts = o.attempts + 1,
      lease_owner = p_worker, lease_until = now() + interval '5 minutes'
      from due where o.id = due.id
    returning o.*
  )
  select c.id, c.meta_lead_id, c.event_name, c.occurred_at, l.normalized_email, l.normalized_phone
    from claimed c
    join public.customers l on l.id = c.lead_id and l.company_id = c.company_id;
end; $$;

-- Asked right before each send: no row means it was switched off, paused or
-- moved to another dataset after the job was claimed.
create function public.meta_capi_checkout(p_id uuid, p_worker text)
returns table (dataset_id text, token_ciphertext text, token_iv text)
language sql security definer set search_path = public as $$
  select s.dataset_id, s.token_ciphertext, s.token_iv
    from public.meta_capi_outbox o
    join public.meta_capi_settings s on s.company_id = o.company_id and s.enabled and s.paused_reason is null
   where o.id = p_id and o.lease_owner = p_worker and o.status = 'sending';
$$;

-- p_outcome: sent | retry | dead | pause (bad credentials stop the company's queue).
create function public.meta_capi_finish(
  p_id uuid, p_worker text, p_outcome text, p_error text default null, p_trace text default null, p_token_iv text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_job public.meta_capi_outbox%rowtype;
begin
  update public.meta_capi_outbox set
    status = case p_outcome when 'sent' then 'sent' when 'dead' then 'failed' else 'pending' end,
    sent_at = case when p_outcome = 'sent' then now() end,
    next_attempt_at = now() + make_interval(mins => least(power(2, attempts)::int, 360)),
    last_error = left(p_error, 300), trace_id = p_trace, lease_owner = null, lease_until = null
   where id = p_id and lease_owner = p_worker and status = 'sending'
  returning * into v_job;
  if v_job.id is null then return; end if;
  if p_outcome = 'sent' then
    update public.meta_capi_settings set last_sent_at = now() where company_id = v_job.company_id;
  elsif p_outcome = 'pause' then
    -- A token replaced while this one was in flight is not to blame.
    update public.meta_capi_settings set paused_reason = left(p_error, 300)
     where company_id = v_job.company_id and token_iv = p_token_iv;
  end if;
end; $$;

revoke all on function public.meta_capi_enqueue(uuid,uuid,text), public.meta_capi_lead_for(uuid,uuid,uuid),
  public.meta_capi_on_change(), public.meta_capi_configure(uuid,uuid,text,text,text,boolean,text),
  public.meta_capi_claim(text,integer), public.meta_capi_checkout(uuid,text),
  public.meta_capi_finish(uuid,text,text,text,text,text)
  from public, anon, authenticated;
grant execute on function public.meta_capi_configure(uuid,uuid,text,text,text,boolean,text),
  public.meta_capi_claim(text,integer), public.meta_capi_checkout(uuid,text),
  public.meta_capi_finish(uuid,text,text,text,text,text) to service_role;
