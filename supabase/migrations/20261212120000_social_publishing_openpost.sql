-- Social publishing: UGCdrop asset → Claude caption → OpenPost (Instagram, TikTok).
-- Resolves OWNER_DECISIONS #9 for Instagram/TikTok with OpenPost as the only
-- social account connector (see docs/ai/SOCIAL_OPENPOST.md).
--
-- Tenant isolation: every table carries company_id; members can only SELECT
-- their own company's rows (get_user_company_id(auth.uid())). Writes go
-- through edge functions with the service role, except brand sources, which
-- owners/admins/managers edit directly. Credential tables have RLS on and no
-- policies, so no client role can read them at all.

-- ---------------------------------------------------------------- settings
create table if not exists public.social_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  emergency_stop boolean not null default false,
  emergency_stop_at timestamptz,
  emergency_stop_by uuid references auth.users(id) on delete set null,
  brand_language text not null default 'da' check (brand_language in ('da','en','de','sv','no')),
  updated_at timestamptz not null default now()
);

-- Approved brand/product source material. Claude may only state facts that
-- trace to one of these rows; anything else is stored as unverified.
create table if not exists public.social_brand_sources (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 20000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists social_brand_sources_company_idx on public.social_brand_sources(company_id);

-- ---------------------------------------------------------------- OpenPost mapping
-- One OpenPost workspace per AAD company. The OpenPost API token itself is a
-- server secret (OPENPOST_API_TOKEN), never stored per row in clear text.
create table if not exists public.social_openpost_workspaces (
  company_id uuid primary key references public.companies(id) on delete cascade,
  openpost_workspace_id text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  provider text not null default 'openpost' check (provider = 'openpost'),
  platform text not null check (platform in ('instagram','tiktok')),
  external_account_id text not null,
  username text,
  avatar_url text,
  status text not null default 'connected' check (status in ('connected','disconnected','needs_reauth')),
  first_publish_approved_at timestamptz,
  first_publish_approved_by uuid references auth.users(id) on delete set null,
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now(),
  disconnected_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (company_id, external_account_id),
  -- lets child tables reference (id, company_id) so a row can never point at another tenant's account
  unique (id, company_id)
);
create index if not exists social_accounts_company_idx on public.social_accounts(company_id, platform);

create table if not exists public.social_automation_policies (
  social_account_id uuid primary key,
  company_id uuid not null,
  mode text not null default 'manual' check (mode in ('manual','auto')),
  paused boolean not null default false,
  max_posts_per_day integer not null default 1 check (max_posts_per_day between 1 and 25),
  min_minutes_between_posts integer not null default 240 check (min_minutes_between_posts between 0 and 1440),
  quiet_hours_start text not null default '22:00' check (quiet_hours_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_hours_end text not null default '08:00' check (quiet_hours_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone text not null default 'Europe/Copenhagen',
  monthly_credit_cap integer check (monthly_credit_cap is null or monthly_credit_cap >= 0),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (social_account_id, company_id) references public.social_accounts(id, company_id) on delete cascade
);

-- ---------------------------------------------------------------- posts + audit
create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  social_account_id uuid not null,
  platform text not null check (platform in ('instagram','tiktok')),
  status text not null default 'draft' check (status in ('draft','awaiting_approval','approved','scheduling','scheduled','published','failed','blocked','cancelled')),
  source_kind text not null default 'ugcdrop' check (source_kind in ('ugcdrop')),
  source_asset_id text not null,
  media_url text not null check (media_url ~ '^https://'),
  media_mime text not null check (media_mime like 'video/%'),
  caption text not null,
  cta text,
  hashtags text[] not null default '{}',
  scheduled_for timestamptz,
  -- provenance (prompt-versioned, model-bound)
  prompt_version text not null,
  model_provider text not null default 'anthropic' check (model_provider = 'anthropic'),
  model text not null check (model like 'claude-%'),
  input_refs jsonb not null default '{}'::jsonb,
  claims jsonb not null default '[]'::jsonb,
  unverified_claims jsonb not null default '[]'::jsonb,
  -- approval: bound to the exact payload via payload_hash
  approval_required boolean not null default true,
  payload_hash text not null,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  approved_payload_hash text,
  -- provider state
  idempotency_key text not null,
  openpost_media_id text,
  openpost_publication_id text,
  openpost_revision integer,
  external_post_id text,
  external_url text,
  attempt_count integer not null default 0,
  next_attempt_at timestamptz,
  last_synced_at timestamptz,
  last_error_code text,
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, idempotency_key),
  unique (id, company_id),
  foreign key (social_account_id, company_id) references public.social_accounts(id, company_id) on delete cascade,
  constraint social_posts_approved_matches_payload check (approved_at is null or approved_payload_hash = payload_hash)
);
create index if not exists social_posts_company_idx on public.social_posts(company_id, created_at desc);
create index if not exists social_posts_work_idx on public.social_posts(status, next_attempt_at) where status in ('scheduling','scheduled','failed');
create index if not exists social_posts_account_time_idx on public.social_posts(social_account_id, scheduled_for);

create table if not exists public.social_post_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  post_id uuid not null,
  event text not null,
  from_status text,
  to_status text,
  actor_kind text not null check (actor_kind in ('user','system','auto')),
  actor_user_id uuid references auth.users(id) on delete set null,
  provider_request_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (post_id, company_id) references public.social_posts(id, company_id) on delete cascade
);
create index if not exists social_post_events_post_idx on public.social_post_events(post_id, created_at);

-- ---------------------------------------------------------------- secrets (service role only)
create table if not exists public.social_provider_credentials (
  company_id uuid not null references public.companies(id) on delete cascade,
  provider text not null check (provider in ('ugcdrop')),
  access_ciphertext text not null,
  access_iv text not null,
  refresh_ciphertext text,
  refresh_iv text,
  key_version integer not null default 1,
  oauth_client_id text,
  scopes text,
  expires_at timestamptz,
  status text not null default 'connected' check (status in ('connected','needs_reauth','revoked')),
  connected_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (company_id, provider)
);

-- PKCE verifier for an OAuth state row (UGCdrop sign-in). Encrypted, short-lived.
create table if not exists public.social_oauth_pending (
  state_id uuid primary key references public.oauth_states(id) on delete cascade,
  verifier_ciphertext text not null,
  verifier_iv text not null,
  key_version integer not null default 1,
  oauth_client_id text not null,
  redirect_uri text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- RLS
alter table public.social_settings enable row level security;
alter table public.social_brand_sources enable row level security;
alter table public.social_openpost_workspaces enable row level security;
alter table public.social_accounts enable row level security;
alter table public.social_automation_policies enable row level security;
alter table public.social_posts enable row level security;
alter table public.social_post_events enable row level security;
alter table public.social_provider_credentials enable row level security;
alter table public.social_oauth_pending enable row level security;

drop policy if exists "Members view social settings" on public.social_settings;
create policy "Members view social settings" on public.social_settings
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Members view brand sources" on public.social_brand_sources;
create policy "Members view brand sources" on public.social_brand_sources
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Editors manage brand sources" on public.social_brand_sources;
create policy "Editors manage brand sources" on public.social_brand_sources
  for all to authenticated
  using (company_id = public.get_user_company_id(auth.uid())
    and (public.has_role(auth.uid(), 'owner') or public.has_role(auth.uid(), 'company_admin') or public.has_role(auth.uid(), 'manager')))
  with check (company_id = public.get_user_company_id(auth.uid())
    and (public.has_role(auth.uid(), 'owner') or public.has_role(auth.uid(), 'company_admin') or public.has_role(auth.uid(), 'manager')));

drop policy if exists "Members view social accounts" on public.social_accounts;
create policy "Members view social accounts" on public.social_accounts
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Members view automation policies" on public.social_automation_policies;
create policy "Members view automation policies" on public.social_automation_policies
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Members view social posts" on public.social_posts;
create policy "Members view social posts" on public.social_posts
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Members view social post events" on public.social_post_events;
create policy "Members view social post events" on public.social_post_events
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
-- social_openpost_workspaces, social_provider_credentials, social_oauth_pending: no policies (service role only).

revoke all on public.social_provider_credentials, public.social_oauth_pending, public.social_openpost_workspaces from anon, authenticated;

-- ---------------------------------------------------------------- updated_at
create or replace function public.social_touch_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists social_posts_touch on public.social_posts;
create trigger social_posts_touch before update on public.social_posts
  for each row execute function public.social_touch_updated_at();
drop trigger if exists social_accounts_touch on public.social_accounts;
create trigger social_accounts_touch before update on public.social_accounts
  for each row execute function public.social_touch_updated_at();

-- Approval binds to the payload: any change to what would be published clears it.
create or replace function public.social_posts_guard_payload() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.payload_hash is distinct from old.payload_hash then
    new.approved_at := null;
    new.approved_by := null;
    new.approved_payload_hash := null;
    if new.status in ('approved') then new.status := 'awaiting_approval'; end if;
  end if;
  return new;
end $$;
drop trigger if exists social_posts_guard_payload on public.social_posts;
create trigger social_posts_guard_payload before update of payload_hash on public.social_posts
  for each row execute function public.social_posts_guard_payload();

-- ---------------------------------------------------------------- atomic publish claim
-- The authority for "may this post be sent to OpenPost now?". Takes a
-- per-account advisory lock so two concurrent workers cannot both pass the
-- daily limit / gap check, and moves the post to 'scheduling' atomically.
-- Mirrors supabase/functions/_shared/social/policy.ts (kept in step by tests).
create or replace function public.social_claim_post_for_publish(p_company_id uuid, p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.social_posts;
  a public.social_accounts;
  pol public.social_automation_policies;
  stop boolean;
  tz text;
  at_ts timestamptz;
  same_day integer;
  too_close boolean;
begin
  select * into p from public.social_posts where id = p_post_id and company_id = p_company_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found', 'status', null); end if;

  if p.status in ('scheduled','published') then
    return jsonb_build_object('ok', false, 'code', 'already_done', 'status', p.status);
  end if;
  if p.status = 'scheduling' and p.updated_at > now() - interval '10 minutes' then
    return jsonb_build_object('ok', false, 'code', 'in_progress', 'status', p.status);
  end if;
  if not (
       p.status = 'approved'
    or (p.status = 'failed' and p.next_attempt_at is not null and p.next_attempt_at <= now() and p.attempt_count < 5)
    or p.status = 'scheduling'  -- stale claim (worker died), older than 10 minutes
  ) then
    return jsonb_build_object('ok', false, 'code', 'not_claimable', 'status', p.status);
  end if;
  if p.approval_required and (p.approved_at is null or p.approved_payload_hash is distinct from p.payload_hash) then
    return jsonb_build_object('ok', false, 'code', 'first_publish_needs_approval', 'status', p.status);
  end if;

  select emergency_stop into stop from public.social_settings where company_id = p_company_id;
  if coalesce(stop, false) then return jsonb_build_object('ok', false, 'code', 'emergency_stop', 'status', p.status); end if;

  select * into a from public.social_accounts where id = p.social_account_id and company_id = p_company_id;
  if not found or a.status = 'disconnected' then return jsonb_build_object('ok', false, 'code', 'account_not_connected', 'status', p.status); end if;
  if a.status = 'needs_reauth' then return jsonb_build_object('ok', false, 'code', 'account_needs_reauth', 'status', p.status); end if;

  select * into pol from public.social_automation_policies where social_account_id = a.id and company_id = p_company_id;
  if found and pol.paused then return jsonb_build_object('ok', false, 'code', 'account_paused', 'status', p.status); end if;

  perform pg_advisory_xact_lock(hashtextextended('social_account:' || a.id::text, 0));

  tz := coalesce(pol.timezone, 'Europe/Copenhagen');
  at_ts := coalesce(p.scheduled_for, now());
  select count(*) into same_day from public.social_posts o
   where o.social_account_id = a.id and o.company_id = p_company_id and o.id <> p.id
     and o.status in ('scheduling','scheduled','published')
     and (coalesce(o.scheduled_for, o.updated_at) at time zone tz)::date = (at_ts at time zone tz)::date;
  if same_day >= coalesce(pol.max_posts_per_day, 1) then
    return jsonb_build_object('ok', false, 'code', 'daily_limit', 'status', p.status);
  end if;
  select exists (
    select 1 from public.social_posts o
     where o.social_account_id = a.id and o.company_id = p_company_id and o.id <> p.id
       and o.status in ('scheduling','scheduled','published')
       and abs(extract(epoch from (coalesce(o.scheduled_for, o.updated_at) - at_ts))) < coalesce(pol.min_minutes_between_posts, 240) * 60
  ) into too_close;
  if too_close then return jsonb_build_object('ok', false, 'code', 'min_gap', 'status', p.status); end if;

  update public.social_posts
     set status = 'scheduling', attempt_count = attempt_count + 1, next_attempt_at = null
   where id = p.id
   returning * into p;
  return jsonb_build_object('ok', true, 'post', to_jsonb(p));
end $$;

revoke all on function public.social_claim_post_for_publish(uuid, uuid) from public, anon, authenticated;
grant execute on function public.social_claim_post_for_publish(uuid, uuid) to service_role;

comment on table public.social_posts is 'UGCdrop → Claude → OpenPost social posts. Writes via edge functions only; approval bound to payload_hash.';
