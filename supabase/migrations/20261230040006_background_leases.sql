-- ARCH-7: every replica ran the hourly learning, calendar sync and research
-- loops. One holder per loop and period.
--
-- Rollback: drop function claim_background_lease; drop table background_leases.

create table if not exists public.background_leases (
  name text primary key check (name ~ '^[a-z][a-z0-9_-]{1,60}$'),
  holder text not null,
  lease_until timestamptz not null
);
alter table public.background_leases enable row level security;
revoke all on public.background_leases from anon, authenticated;

create or replace function public.claim_background_lease(_name text, _holder text, _seconds integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  insert into public.background_leases as l (name, holder, lease_until)
  values (_name, _holder, now() + make_interval(secs => greatest(10, least(_seconds, 86400))))
  on conflict (name) do update set holder = excluded.holder, lease_until = excluded.lease_until
    where l.lease_until <= now();
  get diagnostics v_n = row_count;
  return v_n = 1;
end; $$;
revoke all on function public.claim_background_lease(text,text,integer) from public, anon, authenticated;
grant execute on function public.claim_background_lease(text,text,integer) to service_role;
