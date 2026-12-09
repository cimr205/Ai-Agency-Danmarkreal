-- What each tenant sells, so lead research and call strategies only use
-- offers a person in the company has approved.
--
-- Members write drafts. Only an owner or company admin can approve, and the
-- server sets who approved and when. Changing an approved offer's content
-- sends it back to draft, so AI never uses text nobody has approved.

create table if not exists public.tenant_offers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  target_customers text not null default '' check (char_length(target_customers) <= 1000),
  not_included text not null default '' check (char_length(not_included) <= 1000),
  price_note text check (price_note is null or char_length(price_note) <= 300),
  status text not null default 'draft' check (status in ('draft', 'approved', 'withdrawn')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_offers_approval_recorded check (status <> 'approved' or approved_at is not null)
);

create index if not exists tenant_offers_company_status_idx on public.tenant_offers(company_id, status);

alter table public.tenant_offers enable row level security;

create or replace function public.can_approve_tenant_offers(_company_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $$
  select public.get_user_company_id(auth.uid()) = _company_id
    and exists (
      select 1 from public.user_roles
      where user_id = auth.uid()
        and role in ('owner', 'company_admin')
        and (company_id is null or company_id = _company_id)
    )
    and not public.is_readonly(auth.uid())
$$;

revoke all on function public.can_approve_tenant_offers(uuid) from public;
grant execute on function public.can_approve_tenant_offers(uuid) to authenticated, service_role;

drop policy if exists "Members view own company offers" on public.tenant_offers;
create policy "Members view own company offers" on public.tenant_offers
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Members add own company offers" on public.tenant_offers;
create policy "Members add own company offers" on public.tenant_offers
  for insert to authenticated with check (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Members change own company offers" on public.tenant_offers;
create policy "Members change own company offers" on public.tenant_offers
  for update to authenticated
  using (company_id = public.get_user_company_id(auth.uid()))
  with check (company_id = public.get_user_company_id(auth.uid()));

drop policy if exists "Admins delete own company offers" on public.tenant_offers;
create policy "Admins delete own company offers" on public.tenant_offers
  for delete to authenticated
  using (company_id = public.get_user_company_id(auth.uid()) and public.can_approve_tenant_offers(company_id));


create or replace function public.tenant_offers_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'An offer cannot move to another company' using errcode = '42501';
  end if;

  new.updated_at := now();
  if auth.role() = 'service_role' then
    return new;
  end if;

  -- The server records who approved and when. Nothing else can set it.
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    if new.status = 'approved' then
      if not public.can_approve_tenant_offers(new.company_id) then
        raise exception 'Only an owner or company admin can approve offers' using errcode = '42501';
      end if;
      new.approved_by := auth.uid();
      new.approved_at := now();
    else
      new.approved_by := null;
      new.approved_at := null;
    end if;
    return new;
  end if;

  new.created_by := old.created_by;
  if old.status = 'approved' and new.status = 'approved' and (
    new.name is distinct from old.name or new.description is distinct from old.description
    or new.target_customers is distinct from old.target_customers or new.not_included is distinct from old.not_included
    or new.price_note is distinct from old.price_note
  ) then
    -- Edited content has not been approved.
    new.status := 'draft';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if not public.can_approve_tenant_offers(new.company_id) then
      raise exception 'Only an owner or company admin can approve offers' using errcode = '42501';
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif new.status = 'approved' then
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  else
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tenant_offers_guard on public.tenant_offers;
create trigger trg_tenant_offers_guard
  before insert or update on public.tenant_offers
  for each row execute function public.tenant_offers_guard();

drop trigger if exists trg_block_readonly_write on public.tenant_offers;
create trigger trg_block_readonly_write
  before insert or update or delete on public.tenant_offers
  for each row execute function public.block_readonly_write();

grant select, insert, update, delete on public.tenant_offers to authenticated;
grant all on public.tenant_offers to service_role;
