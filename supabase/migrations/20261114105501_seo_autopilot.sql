-- Already applied in production under this version but was missing from the repository.
-- Recovered from supabase_migrations.schema_migrations so history and code agree.
-- SEO autopilot: run log, task backlog and the human approval queue.
create table public.seo_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null default 'manual' check (trigger in ('manual', 'cron')),
  status text not null default 'running' check (status in ('running', 'ok', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary text,
  error text,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  models_used text[] not null default '{}',
  log jsonb not null default '[]'::jsonb
);
create index seo_runs_started_at_idx on public.seo_runs (started_at desc);

create table public.seo_tasks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  run_id uuid references public.seo_runs (id) on delete set null,
  type text not null check (type in ('technical_audit', 'page_draft', 'page_improvement', 'keyword_cluster', 'link_idea')),
  title text not null,
  target text,
  rationale text,
  priority integer not null default 3 check (priority between 1 and 5),
  status text not null default 'open' check (status in ('open', 'done', 'skipped', 'failed')),
  payload jsonb not null default '{}'::jsonb
);
create index seo_tasks_status_idx on public.seo_tasks (status, priority);

create table public.seo_drafts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  task_id uuid references public.seo_tasks (id) on delete set null,
  run_id uuid references public.seo_runs (id) on delete set null,
  kind text not null check (kind in ('page', 'audit')),
  slug text,
  locale text not null default 'da' check (locale in ('da', 'en', 'de')),
  title text not null,
  meta_description text,
  h1 text,
  content jsonb not null default '{}'::jsonb,
  worker_model text,
  review_model text,
  review_score integer check (review_score between 1 and 10),
  review_notes text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  constraint seo_drafts_page_slug check (kind <> 'page' or slug ~ '^/[a-z0-9-]+(/[a-z0-9-]+)*$')
);
create index seo_drafts_status_idx on public.seo_drafts (status, created_at desc);
create unique index seo_drafts_one_approved_page on public.seo_drafts (locale, slug)
  where kind = 'page' and status = 'approved';

alter table public.seo_runs enable row level security;
alter table public.seo_tasks enable row level security;
alter table public.seo_drafts enable row level security;

create policy "system_admin manages seo_runs" on public.seo_runs
  for all to authenticated
  using (public.has_role(auth.uid(), 'system_admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'system_admin'::public.app_role));
create policy "system_admin manages seo_tasks" on public.seo_tasks
  for all to authenticated
  using (public.has_role(auth.uid(), 'system_admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'system_admin'::public.app_role));
create policy "system_admin manages seo_drafts" on public.seo_drafts
  for all to authenticated
  using (public.has_role(auth.uid(), 'system_admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'system_admin'::public.app_role));

create or replace function public.get_published_seo_pages()
returns table (slug text, locale text, title text, meta_description text, h1 text, content jsonb, published_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select d.slug, d.locale, d.title, d.meta_description, d.h1, d.content, coalesce(d.reviewed_at, d.created_at)
  from public.seo_drafts d
  where d.kind = 'page' and d.status = 'approved'
  order by d.slug;
$$;
revoke all on function public.get_published_seo_pages() from public;
grant execute on function public.get_published_seo_pages() to anon, authenticated;

