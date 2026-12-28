-- Video engine: presenters with consent, render queue with a spend cap,
-- publications to Instagram, and the company's Instagram connection.
--
-- Members read their own company's rows. Money, provider state and tokens are
-- only written by the service role; people act through role-checked functions.
--
-- Rollback: drop the triggers, functions and tables below and the 'ugc' bucket
-- (only if empty).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ugc', 'ugc', false, 104857600, array['image/png','image/jpeg','audio/mpeg','audio/mp4','audio/x-m4a','audio/wav','video/mp4'])
on conflict (id) do nothing;

-- People upload only into their own folder: <company>/uploads/<user>/...
create policy "ugc members upload own files" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'ugc'
    and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text
    and (storage.foldername(name))[2] = 'uploads'
    and (storage.foldername(name))[3] = auth.uid()::text
    and not public.is_readonly(auth.uid()));
create policy "ugc members read company files" on storage.objects
  for select to authenticated using (
    bucket_id = 'ugc' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text);

alter table public.ugc_plans add column if not exists auto_publish boolean not null default false;
alter table public.ugc_plans add column if not exists trend_notes text not null default '' check (char_length(trend_notes) <= 2000);
alter table public.ugc_items add column if not exists voice_path text;
alter table public.ugc_items add column if not exists voice_consented_at timestamptz;
alter table public.ugc_items add constraint ugc_items_id_company unique (id, company_id);

create table public.ugc_presenters (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  portrait_path text not null,
  -- 'own': a real person who registered their own face. 'generated': an AI face that is nobody.
  source text not null check (source in ('own','generated')),
  owner_user_id uuid references auth.users(id) on delete set null,
  consent_text text,
  consented_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, company_id),
  check (source = 'generated' or (consent_text is not null and consented_at is not null))
);

create table public.ugc_budgets (
  company_id uuid primary key references public.companies(id) on delete cascade,
  monthly_cap_cents integer not null default 0 check (monthly_cap_cents between 0 and 1000000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.ugc_spend (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('video','image')),
  cents integer not null check (cents >= 0),
  created_at timestamptz not null default now()
);
create index ugc_spend_month_idx on public.ugc_spend(company_id, created_at);

create table public.ugc_render_jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  item_id uuid not null,
  item_version integer not null,
  presenter_id uuid not null,
  spend_id uuid not null references public.ugc_spend(id),
  model text not null,
  seconds integer not null,
  -- 'unknown': the provider may or may not have taken it; never submitted again
  status text not null default 'queued' check (status in ('queued','submitting','submitted','done','failed','cancelled','unknown')),
  provider_job_id text,
  polling_url text,
  output_path text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, company_id),
  foreign key (item_id, company_id) references public.ugc_items(id, company_id) on delete cascade,
  foreign key (presenter_id, company_id) references public.ugc_presenters(id, company_id) on delete cascade
);
create unique index ugc_render_jobs_one_per_version on public.ugc_render_jobs(item_id, item_version)
  where status not in ('failed','cancelled');
create index ugc_render_jobs_work_idx on public.ugc_render_jobs(status, updated_at);

create table public.ugc_publications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  job_id uuid not null unique,
  caption text not null check (char_length(caption) <= 2200),
  scheduled_for timestamptz not null,
  -- 'unknown': Instagram may or may not have published it; never sent again
  status text not null default 'scheduled' check (status in ('scheduled','processing','publishing','published','failed','cancelled','unknown')),
  container_id text,
  media_id text,
  error text,
  locked_until timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  -- the account the video was released to; another account needs a new release
  ig_user_id text not null,
  revision uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (job_id, company_id) references public.ugc_render_jobs(id, company_id) on delete cascade
);
create index ugc_publications_due_idx on public.ugc_publications(status, scheduled_for);

create table public.ugc_instagram (
  company_id uuid primary key references public.companies(id) on delete cascade,
  ig_user_id text not null,
  username text,
  token_ciphertext text not null,
  token_iv text not null,
  token_key_version integer not null,
  expires_at timestamptz not null,
  connected_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.ugc_oauth_states (
  state_hash text primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '10 minutes'
);

do $$
declare t text;
begin
  foreach t in array array['ugc_presenters','ugc_budgets','ugc_spend','ugc_render_jobs','ugc_publications','ugc_instagram','ugc_oauth_states'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  -- tokens and OAuth state stay invisible to the browser
  foreach t in array array['ugc_presenters','ugc_budgets','ugc_spend','ugc_render_jobs','ugc_publications'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (company_id = public.get_user_company_id(auth.uid()))', t || '_select', t);
  end loop;
end $$;

-- ------------------------------------------------------------- presenters, voice
create or replace function public.ugc_add_own_presenter(p_name text, p_path text, p_consent_text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_id uuid;
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','employee','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  if coalesce(p_consent_text, '') !~ '\S' then raise exception 'ugc_consent_missing'; end if;
  -- only a picture the caller uploaded themselves
  if p_path not like v_company::text || '/uploads/' || auth.uid()::text || '/%'
     or not exists (select 1 from storage.objects o where o.bucket_id = 'ugc' and o.name = p_path) then
    raise exception 'ugc_file_missing';
  end if;
  insert into public.ugc_presenters (company_id, name, portrait_path, source, owner_user_id, consent_text, consented_at)
  values (v_company, p_name, p_path, 'own', auth.uid(), p_consent_text, now())
  returning id into v_id;
  return v_id;
end $$;

-- The person themselves, or an admin, can withdraw a face. Unfinished work with it stops.
create or replace function public.ugc_revoke_presenter(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); p public.ugc_presenters%rowtype;
begin
  select * into p from public.ugc_presenters where id = p_id and company_id = v_company for update;
  if not found or not (coalesce(p.owner_user_id = auth.uid(), false) or public.ugc_caller_has(array['owner','company_admin','system_admin'])) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  update public.ugc_presenters set revoked_at = coalesce(revoked_at, now()) where id = p_id;
  update public.ugc_render_jobs set status = 'cancelled', updated_at = now()
    where presenter_id = p_id and status = 'queued';
  update public.ugc_publications u set status = 'cancelled', error = 'consent_withdrawn', updated_at = now()
    from public.ugc_render_jobs j
    where u.job_id = j.id and j.presenter_id = p_id and u.status in ('scheduled','processing');
  return p.portrait_path;
end $$;

create or replace function public.ugc_set_item_voice(p_id uuid, p_version integer, p_path text, p_consent_text text)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','employee','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  if p_path is not null and coalesce(p_consent_text, '') !~ '\S' then raise exception 'ugc_consent_missing'; end if;
  -- a voice is personal: only a recording the caller uploaded
  if p_path is not null and (p_path not like v_company::text || '/uploads/' || auth.uid()::text || '/%'
     or not exists (select 1 from storage.objects o where o.bucket_id = 'ugc' and o.name = p_path)) then
    raise exception 'ugc_file_missing';
  end if;
  -- a different sound is a different video: it needs approval again
  update public.ugc_items set voice_path = p_path, voice_consented_at = case when p_path is not null then now() end,
    status = case when script ~ '\S' then 'scripted' else 'planned' end, approved_at = null, approved_by = null,
    edited = true, version = version + 1, updated_at = now()
  where id = p_id and company_id = v_company and version = p_version and status <> 'cancelled';
  if not found then raise exception 'ugc_changed_meanwhile'; end if;
end $$;

create or replace function public.ugc_drop_stale_voice()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.script is distinct from old.script then
    new.voice_path := null;
    new.voice_consented_at := null;
  end if;
  return new;
end $$;
create trigger ugc_drop_stale_voice before update of script on public.ugc_items
  for each row execute function public.ugc_drop_stale_voice();

-- A changed or removed video never keeps its old render queued or its post scheduled.
create or replace function public.ugc_item_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.version <> old.version then
    update public.ugc_render_jobs set status = 'cancelled', updated_at = now()
      where item_id = new.id and status = 'queued';
    update public.ugc_publications u set status = 'cancelled', error = 'video_changed', updated_at = now()
      from public.ugc_render_jobs j
      where u.job_id = j.id and j.item_id = new.id and u.status in ('scheduled','processing');
  end if;
  return new;
end $$;
create trigger ugc_item_changed after update on public.ugc_items
  for each row execute function public.ugc_item_changed();

-- ------------------------------------------------------------- settings
-- Renders are paid by the platform's provider account, so only the platform
-- operator may allow spending. Zero (the default) means nothing is rendered.
create or replace function public.ugc_set_budget(p_cents integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  insert into public.ugc_budgets (company_id, monthly_cap_cents, updated_by) values (v_company, p_cents, auth.uid())
  on conflict (company_id) do update set monthly_cap_cents = excluded.monthly_cap_cents, updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.ugc_set_options(p_auto_publish boolean, p_trend_notes text)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_auto boolean;
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  select auto_publish into v_auto from public.ugc_plans where company_id = v_company for update;
  if not found then raise exception 'ugc_plan_missing'; end if;
  -- posting without a person looking is an owner/admin decision
  if p_auto_publish is distinct from v_auto and not public.ugc_caller_has(array['owner','company_admin','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  update public.ugc_plans set auto_publish = p_auto_publish, trend_notes = coalesce(p_trend_notes, ''), updated_at = now()
  where company_id = v_company;
  if not p_auto_publish then
    update public.ugc_publications set status = 'cancelled', error = 'automation_off', updated_at = now()
    where company_id = v_company and approved_by is null and status in ('scheduled','processing');
  end if;
end $$;

-- ------------------------------------------------------------- money and queue
-- Books an amount against this month's cap, or returns null when it does not fit.
create or replace function public.ugc_reserve_spend(p_company uuid, p_cents integer, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_cap int; v_used int; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('ugc_spend:' || p_company::text, 0));
  select monthly_cap_cents into v_cap from public.ugc_budgets where company_id = p_company;
  select coalesce(sum(cents), 0) into v_used from public.ugc_spend
    where company_id = p_company and created_at >= date_trunc('month', now());
  if v_used + p_cents > coalesce(v_cap, 0) then return null; end if;
  insert into public.ugc_spend (company_id, kind, cents) values (p_company, p_kind, p_cents) returning id into v_id;
  return v_id;
end $$;

create or replace function public.ugc_queue_render(
  p_company uuid, p_item uuid, p_version integer, p_presenter uuid, p_model text, p_seconds integer, p_cents integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare it public.ugc_items%rowtype; v_spend uuid; v_id uuid;
begin
  select * into it from public.ugc_items where id = p_item and company_id = p_company for update;
  if not found or it.version <> p_version then raise exception 'ugc_changed_meanwhile'; end if;
  if it.status <> 'approved' then raise exception 'ugc_not_approved'; end if;
  if it.scheduled_for <= now() then raise exception 'ugc_time_in_past'; end if;
  if not exists (select 1 from public.ugc_presenters where id = p_presenter and company_id = p_company and revoked_at is null) then
    raise exception 'ugc_presenter_missing';
  end if;
  if exists (select 1 from public.ugc_render_jobs where item_id = p_item and item_version = p_version and status not in ('failed','cancelled')) then
    raise exception 'ugc_already_queued';
  end if;
  v_spend := public.ugc_reserve_spend(p_company, p_cents, 'video');
  if v_spend is null then raise exception 'ugc_over_budget'; end if;
  insert into public.ugc_render_jobs (company_id, item_id, item_version, presenter_id, spend_id, model, seconds)
  values (p_company, p_item, p_version, p_presenter, v_spend, p_model, p_seconds) returning id into v_id;
  return v_id;
end $$;

-- A job that was never sent costs nothing.
create or replace function public.ugc_job_cancelled()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status = 'queued' then
    update public.ugc_spend set cents = 0 where id = new.spend_id;
  end if;
  return new;
end $$;
create trigger ugc_job_cancelled after update of status on public.ugc_render_jobs
  for each row execute function public.ugc_job_cancelled();

-- Hands each queued job to exactly one worker. One left in 'submitting' too long
-- may already be at the provider, so it is parked as 'unknown', never resent.
create or replace function public.ugc_claim_renders(p_limit integer)
returns setof public.ugc_render_jobs language plpgsql security definer set search_path = public as $$
begin
  update public.ugc_render_jobs set status = 'unknown', error = 'submit_interrupted', updated_at = now()
    where status = 'submitting' and updated_at < now() - interval '10 minutes';
  -- money booked in an earlier month does not count against this one's cap
  update public.ugc_render_jobs j set status = 'cancelled', error = 'month_changed', updated_at = now()
    from public.ugc_spend s
    where s.id = j.spend_id and j.status = 'queued' and s.created_at < date_trunc('month', now());
  return query
  update public.ugc_render_jobs set status = 'submitting', updated_at = now()
  where id in (
    select j.id from public.ugc_render_jobs j
    join public.ugc_presenters p on p.id = j.presenter_id and p.revoked_at is null
    where j.status = 'queued'
      and not exists (select 1 from public.social_settings s where s.company_id = j.company_id and s.emergency_stop)
    order by j.created_at limit p_limit
    for update of j skip locked)
  returning *;
end $$;

-- ------------------------------------------------------------- publishing
create or replace function public.ugc_create_publication(p_company uuid, p_job uuid, p_caption text, p_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare j public.ugc_render_jobs%rowtype; it public.ugc_items%rowtype; v_id uuid; v_account text;
begin
  select ig_user_id into v_account from public.ugc_instagram where company_id = p_company;
  if v_account is null then raise exception 'ugc_instagram_missing'; end if;
  select * into j from public.ugc_render_jobs where id = p_job and company_id = p_company;
  if not found or j.status <> 'done' then raise exception 'ugc_video_not_ready'; end if;
  select * into it from public.ugc_items where id = j.item_id for update;
  if it.version <> j.item_version or it.status <> 'approved' then raise exception 'ugc_changed_meanwhile'; end if;
  if it.scheduled_for <= now() then raise exception 'ugc_time_in_past'; end if;
  if exists (select 1 from public.ugc_presenters where id = j.presenter_id and revoked_at is not null) then
    raise exception 'ugc_presenter_missing';
  end if;
  if p_user is null then
    -- automatic: only ever a first post, never one a person has cancelled
    insert into public.ugc_publications (company_id, job_id, caption, scheduled_for, ig_user_id)
    values (p_company, p_job, p_caption, it.scheduled_for, v_account)
    on conflict (job_id) do nothing returning id into v_id;
    return v_id;
  end if;
  insert into public.ugc_publications (company_id, job_id, caption, scheduled_for, approved_by, ig_user_id)
  values (p_company, p_job, p_caption, it.scheduled_for, p_user, v_account)
  on conflict (job_id) do update set caption = excluded.caption, scheduled_for = excluded.scheduled_for,
    status = 'scheduled', container_id = null, error = null, approved_by = excluded.approved_by,
    ig_user_id = excluded.ig_user_id, revision = gen_random_uuid(), updated_at = now()
    where public.ugc_publications.status in ('scheduled','failed','cancelled')
  returning id into v_id;
  if v_id is null then raise exception 'ugc_changed_meanwhile'; end if;
  return v_id;
end $$;

-- A person has seen the finished video and releases it.
create or replace function public.ugc_approve_video(p_job uuid, p_caption text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  return public.ugc_create_publication(v_company, p_job, coalesce(p_caption, ''), auth.uid());
end $$;

create or replace function public.ugc_cancel_publication(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  update public.ugc_publications set status = 'cancelled', updated_at = now()
  where id = p_id and company_id = v_company and status in ('scheduled','processing');
  if not found then raise exception 'ugc_changed_meanwhile'; end if;
end $$;

-- Due posts (and, ten minutes ahead, the upload Instagram needs first). Posting
-- itself only happens at or after scheduled_for.
create or replace function public.ugc_claim_publications(p_limit integer)
returns setof public.ugc_publications language plpgsql security definer set search_path = public as $$
begin
  update public.ugc_publications set status = 'unknown', error = 'publish_interrupted', updated_at = now()
    where status = 'publishing' and locked_until < now();
  update public.ugc_publications set status = 'failed', error = 'missed_time', updated_at = now()
    where status in ('scheduled','processing') and scheduled_for < now() - interval '6 hours';
  return query
  update public.ugc_publications set locked_until = now() + interval '3 minutes', updated_at = now()
  where id in (
    select u.id from public.ugc_publications u
    join public.ugc_instagram i on i.company_id = u.company_id and i.ig_user_id = u.ig_user_id
    where u.status in ('scheduled','processing') and u.locked_until <= now()
      and (u.approved_by is not null or exists (select 1 from public.ugc_plans p where p.company_id = u.company_id and p.auto_publish))
      and u.scheduled_for <= now() + interval '10 minutes'
      and not exists (select 1 from public.social_settings s where s.company_id = u.company_id and s.emergency_stop)
    order by u.scheduled_for limit p_limit
    for update of u skip locked)
  returning *;
end $$;

do $$
declare f text;
begin
  foreach f in array array['ugc_item_changed()','ugc_job_cancelled()','ugc_reserve_spend(uuid, integer, text)',
    'ugc_queue_render(uuid, uuid, integer, uuid, text, integer, integer)','ugc_claim_renders(integer)',
    'ugc_create_publication(uuid, uuid, text, uuid)','ugc_claim_publications(integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['ugc_add_own_presenter(text, text, text)','ugc_revoke_presenter(uuid)','ugc_set_item_voice(uuid, integer, text, text)',
    'ugc_set_budget(integer)','ugc_set_options(boolean, text)','ugc_approve_video(uuid, text)','ugc_cancel_publication(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
