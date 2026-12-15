-- Website analysis in onboarding: the customer gives their website, the
-- website-analysis function reads it and builds a business profile (what
-- they sell, to whom, USP, tone) with the page each fact came from.
--
-- It starts before the company exists, so a row belongs to the user first and
-- gets company_id when the profile is applied. Only the edge function (service
-- role) writes; users can read their own rows and their company's.

create table if not exists public.business_analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete cascade,
  website text not null check (char_length(website) between 1 and 300),
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  progress integer not null default 0 check (progress between 0 and 100),
  progress_label text check (progress_label is null or char_length(progress_label) <= 300),
  -- Pages read: url, title, text (text is kept for a re-run and dropped from API answers).
  pages jsonb not null default '[]'::jsonb,
  -- Contact details and CVR numbers found on the site, and the CVR record.
  facts jsonb not null default '{}'::jsonb,
  profile jsonb,
  error_message text check (error_message is null or char_length(error_message) <= 500),
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists business_analyses_user_created_idx on public.business_analyses(user_id, created_at desc);
create index if not exists business_analyses_company_idx on public.business_analyses(company_id) where company_id is not null;

alter table public.business_analyses enable row level security;

drop policy if exists "Users view own analyses" on public.business_analyses;
create policy "Users view own analyses" on public.business_analyses
  for select to authenticated
  using (user_id = auth.uid() or company_id = public.get_user_company_id(auth.uid()));

revoke insert, update, delete on public.business_analyses from anon, authenticated;
grant select on public.business_analyses to authenticated;
grant all on public.business_analyses to service_role;
