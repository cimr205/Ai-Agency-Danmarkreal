-- AI receptionist: which agent answers which phone number.
--
-- The tenant of an incoming call is found from the called number only. A
-- number is answered when exactly one company owns it in phone_provisions,
-- that same company has switched it on here, its agent is active and its
-- subscription gives access. Anything else is refused.
--
-- phone_provisions becomes the ownership record, so browsers can no longer
-- insert into it. Only the edge functions (service role) do that; no frontend
-- code did.
--
-- Rollback: drop functions record_voice_message, start_inbound_voice_call,
-- save_voice_inbound_number; drop table voice_inbound_numbers; drop index
-- voice_calls_inbound_sid_unique; drop columns direction, message_recorded_at
-- from voice_calls; recreate policy "Users can create phone provisions" and
-- grant insert, update on phone_provisions to authenticated.

create table if not exists public.voice_inbound_numbers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  agent_id uuid not null references public.voice_agents(id) on delete cascade,
  phone_number text not null check (phone_number ~ '^\+[0-9]{8,15}$'),
  enabled boolean not null default false,
  transfer_number text check (transfer_number is null or transfer_number ~ '^\+[0-9]{8,15}$'),
  greeting text check (greeting is null or length(greeting) between 1 and 500),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, phone_number),
  check (transfer_number is distinct from phone_number)
);
-- Two companies can never answer the same number.
create unique index if not exists voice_inbound_numbers_enabled_unique
  on public.voice_inbound_numbers(phone_number) where enabled;
create index if not exists voice_inbound_numbers_agent_idx on public.voice_inbound_numbers(agent_id);

alter table public.voice_inbound_numbers enable row level security;
drop policy if exists "Members view inbound voice numbers" on public.voice_inbound_numbers;
create policy "Members view inbound voice numbers" on public.voice_inbound_numbers
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke all on public.voice_inbound_numbers from anon, authenticated;
grant select on public.voice_inbound_numbers to authenticated;
grant all on public.voice_inbound_numbers to service_role;

alter table public.voice_calls
  add column if not exists direction text not null default 'outbound' check (direction in ('inbound', 'outbound')),
  add column if not exists message_recorded_at timestamptz;
create unique index if not exists voice_calls_inbound_sid_unique
  on public.voice_calls(twilio_call_sid) where direction = 'inbound';

drop policy if exists "Users can create phone provisions" on public.phone_provisions;
revoke insert, update on public.phone_provisions from anon, authenticated;

-- Owner or admin sets who answers a number.
create or replace function public.save_voice_inbound_number(
  _phone_number text, _agent_id uuid, _enabled boolean, _transfer_number text default null, _greeting text default null
) returns public.voice_inbound_numbers
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_company uuid := public.get_user_company_id(v_user);
  v_number text := public.normalize_phone_number(_phone_number);
  v_transfer text := public.normalize_phone_number(_transfer_number);
  v_row public.voice_inbound_numbers;
begin
  if auth.role() is distinct from 'authenticated' or v_company is null
     or not (public.has_role(v_user, 'owner') or public.is_company_admin(v_user)) then
    raise exception 'Only an owner or admin can change the AI receptionist' using errcode = '42501';
  end if;
  if v_number is null then
    raise exception 'A valid phone number is required' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(_transfer_number, '')), '') is not null and v_transfer is null then
    raise exception 'The transfer number is not a valid phone number' using errcode = '22023';
  end if;
  if v_transfer = v_number
     or exists (select 1 from public.voice_inbound_numbers where phone_number = v_transfer and enabled) then
    raise exception 'The transfer number must not be answered by the AI receptionist' using errcode = '22023';
  end if;
  if not exists (select 1 from public.voice_agents where id = _agent_id and company_id = v_company) then
    raise exception 'Agent not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.phone_provisions
                  where company_id = v_company and public.normalize_phone_number(phone_number) = v_number) then
    raise exception 'The phone number does not belong to this workspace' using errcode = '42501';
  end if;
  if coalesce(_enabled, false) and exists (
    select 1 from public.phone_provisions
     where company_id <> v_company and public.normalize_phone_number(phone_number) = v_number
  ) then
    raise exception 'The phone number is registered to more than one workspace' using errcode = '23505';
  end if;

  insert into public.voice_inbound_numbers as n (company_id, agent_id, phone_number, enabled, transfer_number, greeting, updated_by)
  values (v_company, _agent_id, v_number, coalesce(_enabled, false), v_transfer, nullif(trim(_greeting), ''), v_user)
  on conflict (company_id, phone_number) do update set
    agent_id = excluded.agent_id, enabled = excluded.enabled, transfer_number = excluded.transfer_number,
    greeting = excluded.greeting, updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.save_voice_inbound_number(text,uuid,boolean,text,text) from public, anon;
grant execute on function public.save_voice_inbound_number(text,uuid,boolean,text,text) to authenticated;

-- Finds the tenant and agent for an incoming call and creates its voice_calls
-- row once per CallSid. Returns
-- {status, call_id, company_id, company_name, language, greeting, duplicate}
-- status: accepted | invalid | unknown_number | ambiguous_number | agent_unavailable | no_access | sid_conflict
create or replace function public.start_inbound_voice_call(_to text, _from text, _call_sid text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_to text := public.normalize_phone_number(_to);
  v_owners uuid[];
  v_number public.voice_inbound_numbers;
  v_agent public.voice_agents;
  v_call public.voice_calls;
  v_duplicate boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if v_to is null or coalesce(_call_sid, '') !~ '^CA[0-9a-fA-F]{32}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select array_agg(distinct company_id) into v_owners
    from public.phone_provisions where public.normalize_phone_number(phone_number) = v_to;
  if coalesce(cardinality(v_owners), 0) = 0 then
    return jsonb_build_object('status', 'unknown_number');
  elsif cardinality(v_owners) > 1 then
    return jsonb_build_object('status', 'ambiguous_number');
  end if;
  select * into v_number from public.voice_inbound_numbers
    where phone_number = v_to and enabled and company_id = v_owners[1];
  if not found then
    return jsonb_build_object('status', 'unknown_number');
  end if;
  select * into v_agent from public.voice_agents
    where id = v_number.agent_id and company_id = v_number.company_id and is_active;
  if not found then
    return jsonb_build_object('status', 'agent_unavailable');
  end if;
  if not public.company_has_access(v_number.company_id) then
    return jsonb_build_object('status', 'no_access');
  end if;

  insert into public.voice_calls(company_id, agent_id, direction, to_number, from_number, twilio_call_sid, status, started_at)
  values (v_number.company_id, v_agent.id, 'inbound', v_to, nullif(left(trim(coalesce(_from, '')), 40), ''), _call_sid, 'in-progress', now())
  on conflict (twilio_call_sid) where direction = 'inbound' do nothing
  returning * into v_call;
  if v_call.id is null then
    v_duplicate := true;
    select * into v_call from public.voice_calls where twilio_call_sid = _call_sid and direction = 'inbound';
    if v_call.company_id is distinct from v_number.company_id or v_call.to_number is distinct from v_to then
      return jsonb_build_object('status', 'sid_conflict');
    end if;
  end if;

  return jsonb_build_object('status', 'accepted', 'call_id', v_call.id, 'company_id', v_call.company_id,
    'company_name', (select name from public.companies where id = v_call.company_id),
    'language', v_agent.language, 'greeting', v_number.greeting, 'duplicate', v_duplicate);
end; $$;
revoke all on function public.start_inbound_voice_call(text,text,text) from public, anon, authenticated;
grant execute on function public.start_inbound_voice_call(text,text,text) to service_role;

-- Saves the caller's message: summary on the call and one task, in one
-- transaction and only once. The customer is linked only when exactly one
-- customer in the workspace has that number.
create or replace function public.record_voice_message(
  _call_id uuid, _summary text, _title text, _description text,
  _callback_number text default null, _create_task boolean default true
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_call public.voice_calls;
  v_customers uuid[];
  v_actor uuid;
  v_task uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_call from public.voice_calls where id = _call_id and direction = 'inbound' for update;
  if not found then
    raise exception 'Inbound call not found' using errcode = 'P0002';
  end if;
  if v_call.message_recorded_at is not null then
    return jsonb_build_object('duplicate', true);
  end if;

  select array_agg(id) into v_customers from public.customers
    where company_id = v_call.company_id
      and normalized_phone = coalesce(public.normalize_phone_number(_callback_number), public.normalize_phone_number(v_call.from_number));

  if coalesce(_create_task, true) then
    select user_id into v_actor from public.user_roles
      where company_id = v_call.company_id and role in ('owner', 'company_admin')
      order by (role = 'owner') desc, user_id limit 1;
    if v_actor is null then
      raise exception 'The workspace has no owner or admin to create the task' using errcode = 'P0002';
    end if;
    insert into public.tasks(company_id, created_by, title, description, status, priority, due_date, lead_id, idempotency_key)
    values (v_call.company_id, v_actor, left(_title, 200), left(_description, 4000), 'pending', 'high',
            (now() at time zone 'Europe/Copenhagen')::date,
            case when cardinality(v_customers) = 1 then v_customers[1] end, 'voice-message:' || v_call.id)
    returning id into v_task;
  end if;

  update public.voice_calls set summary = left(_summary, 2000), message_recorded_at = now(),
      lead_id = case when cardinality(v_customers) = 1 then v_customers[1] else lead_id end
    where id = v_call.id;
  return jsonb_build_object('duplicate', false, 'task_id', v_task);
end; $$;
revoke all on function public.record_voice_message(uuid,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.record_voice_message(uuid,text,text,text,text,boolean) to service_role;
