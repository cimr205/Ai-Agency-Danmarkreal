-- Direct TikTok publishing: one connected TikTok account per company and a log
-- of what was sent. Both are read and written only by the `tiktok` edge
-- function; browsers get no access, so tokens never leave the server.

create table public.tiktok_connections (
  company_id uuid primary key references public.companies(id) on delete cascade,
  open_id text not null,
  access_token_ciphertext text not null,
  access_token_iv text not null,
  access_key_version int not null,
  access_expires_at timestamptz not null,
  refresh_token_ciphertext text not null,
  refresh_token_iv text not null,
  refresh_key_version int not null,
  refresh_expires_at timestamptz not null,
  connected_by uuid not null,
  updated_at timestamptz not null default now()
);

create table public.tiktok_posts (
  -- Chosen by the browser, so the same click can never post twice.
  id uuid not null,
  company_id uuid not null references public.companies(id) on delete cascade,
  publish_id text,
  status text not null default 'SENDING',
  fail_reason text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (company_id, id)
);

alter table public.tiktok_connections enable row level security;
alter table public.tiktok_posts enable row level security;
revoke all on public.tiktok_connections, public.tiktok_posts from public, anon, authenticated;
grant all on public.tiktok_connections, public.tiktok_posts to service_role;
