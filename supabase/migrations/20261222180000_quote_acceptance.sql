-- Verifiable customer acceptance of a quote. A sent quote gets a one-time
-- link (only its hash is stored). Acceptance records who accepted, which
-- version and the exact content hash; a quote changed after the link was
-- issued cannot be accepted through it. Acceptance, invoice and payment stay
-- separate states. The AI can only mark a deal as won when an accepted
-- quote or a paid invoice proves it.
--
-- Rollback: drop functions issue_quote_acceptance_link, get_quote_by_token,
-- accept_quote_by_token, deal_close_evidence, quote_content_hash;
-- drop tables quote_acceptances, quote_acceptance_links.

create or replace function public.quote_content_hash(_q public.quotes)
returns text language sql immutable set search_path = public as $$
  select encode(extensions.digest(
    coalesce(_q.lines::text, '') || '|' || coalesce(_q.subtotal::text, '') || '|' || coalesce(_q.vat_amount::text, '') || '|' ||
    coalesce(_q.total::text, '') || '|' || coalesce(_q.valid_until::text, '') || '|' || coalesce(_q.title, ''), 'sha256'), 'hex');
$$;

create table if not exists public.quote_acceptance_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  quote_id uuid not null references public.quotes(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  quote_version integer not null,
  content_hash text not null,
  expires_at timestamptz not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists quote_acceptance_links_quote_idx on public.quote_acceptance_links(quote_id);

create table if not exists public.quote_acceptances (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  quote_id uuid not null unique references public.quotes(id) on delete cascade,
  link_id uuid not null references public.quote_acceptance_links(id) on delete restrict,
  quote_version integer not null,
  content_hash text not null,
  total numeric,
  accepted_name text not null check (length(trim(accepted_name)) between 2 and 200),
  ip_hash text,
  user_agent text,
  accepted_at timestamptz not null default clock_timestamp()
);

alter table public.quote_acceptance_links enable row level security;
alter table public.quote_acceptances enable row level security;
drop policy if exists "Members view quote links" on public.quote_acceptance_links;
create policy "Members view quote links" on public.quote_acceptance_links
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Members view quote acceptances" on public.quote_acceptances;
create policy "Members view quote acceptances" on public.quote_acceptances
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.quote_acceptance_links from anon, authenticated;
revoke insert, update, delete on public.quote_acceptances from anon, authenticated, service_role;
revoke all on public.quote_acceptance_links from anon;
revoke all on public.quote_acceptances from anon;

-- The caller makes a random token and sends only its sha256 here.
create or replace function public.issue_quote_acceptance_link(_quote_id uuid, _token_hash text, _valid_days integer default 30)
returns public.quote_acceptance_links
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_user_company_id(auth.uid());
  v_quote public.quotes;
  v_row public.quote_acceptance_links;
begin
  if auth.role() <> 'authenticated' or v_company is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_quote from public.quotes where id = _quote_id and company_id = v_company for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_quote.status <> 'sent' then raise exception 'Only a sent quote can be accepted' using errcode = '55000'; end if;
  if v_quote.valid_until is not null and v_quote.valid_until < current_date then
    raise exception 'The quote has expired' using errcode = '55000';
  end if;
  update public.quote_acceptance_links set revoked_at = now() where quote_id = _quote_id and used_at is null and revoked_at is null;
  insert into public.quote_acceptance_links(company_id, quote_id, token_hash, quote_version, content_hash, expires_at, created_by)
  values (v_company, _quote_id, lower(_token_hash), v_quote.version, public.quote_content_hash(v_quote),
          least(now() + make_interval(days => greatest(1, least(coalesce(_valid_days, 30), 90))),
                coalesce((v_quote.valid_until + 1)::timestamptz, 'infinity')), auth.uid())
  returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.issue_quote_acceptance_link(uuid,text,integer) from public, anon;
grant execute on function public.issue_quote_acceptance_link(uuid,text,integer) to authenticated;

-- What the customer sees. Nothing internal (notes, ids of staff).
create or replace function public.get_quote_by_token(_token_hash text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_link public.quote_acceptance_links; v_quote public.quotes; v_company text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_link from public.quote_acceptance_links where token_hash = lower(_token_hash);
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  select * into v_quote from public.quotes where id = v_link.quote_id;
  select name into v_company from public.companies where id = v_link.company_id;
  return jsonb_build_object(
    'state', case
      when v_link.used_at is not null or v_quote.status = 'accepted' then 'accepted'
      when v_link.revoked_at is not null then 'replaced'
      when v_link.expires_at < now() or v_quote.status = 'expired' then 'expired'
      when v_quote.status <> 'sent' then 'unavailable'
      when v_quote.version <> v_link.quote_version or public.quote_content_hash(v_quote) <> v_link.content_hash then 'changed'
      else 'open' end,
    'company', v_company, 'title', v_quote.title, 'lines', v_quote.lines, 'subtotal', v_quote.subtotal,
    'vat_amount', v_quote.vat_amount, 'total', v_quote.total, 'valid_until', v_quote.valid_until);
end; $$;
revoke all on function public.get_quote_by_token(text) from public, anon, authenticated;
grant execute on function public.get_quote_by_token(text) to service_role;

create or replace function public.accept_quote_by_token(_token_hash text, _name text, _ip_hash text, _user_agent text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_link public.quote_acceptance_links; v_quote public.quotes; v_acc public.quote_acceptances;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_link from public.quote_acceptance_links where token_hash = lower(_token_hash) for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  select * into v_quote from public.quotes where id = v_link.quote_id for update;
  if v_link.used_at is not null then
    select * into v_acc from public.quote_acceptances where quote_id = v_quote.id;
    return jsonb_build_object('status', 'accepted', 'replay', true, 'accepted_at', v_acc.accepted_at);
  end if;
  if v_link.revoked_at is not null then return jsonb_build_object('status', 'replaced'); end if;
  if v_link.expires_at < now() or (v_quote.valid_until is not null and v_quote.valid_until < current_date) then
    return jsonb_build_object('status', 'expired');
  end if;
  if v_quote.status <> 'sent' then return jsonb_build_object('status', 'unavailable'); end if;
  if v_quote.version <> v_link.quote_version or public.quote_content_hash(v_quote) <> v_link.content_hash then
    return jsonb_build_object('status', 'changed');
  end if;
  if length(trim(coalesce(_name, ''))) < 2 then return jsonb_build_object('status', 'name_required'); end if;

  update public.quotes set status = 'accepted', accepted_at = now(), version = version + 1, updated_at = now() where id = v_quote.id;
  insert into public.quote_acceptances(company_id, quote_id, link_id, quote_version, content_hash, total, accepted_name, ip_hash, user_agent)
  values (v_link.company_id, v_quote.id, v_link.id, v_link.quote_version, v_link.content_hash, v_quote.total,
          left(trim(_name), 200), _ip_hash, left(_user_agent, 300))
  returning * into v_acc;
  update public.quote_acceptance_links set used_at = now() where id = v_link.id;
  perform public.emit_workspace_event(v_link.company_id, 'quote.accepted', 'quote-accept', 'quote', v_quote.id::text,
    jsonb_build_object('acceptance_id', v_acc.id, 'total', v_quote.total, 'deal_id', v_quote.deal_id, 'customer_id', v_quote.customer_id),
    null::uuid, 'quote-accepted:' || v_quote.id::text);
  return jsonb_build_object('status', 'accepted', 'replay', false, 'accepted_at', v_acc.accepted_at, 'acceptance_id', v_acc.id);
end; $$;
revoke all on function public.accept_quote_by_token(text,text,text,text) from public, anon, authenticated;
grant execute on function public.accept_quote_by_token(text,text,text,text) to service_role;

-- Evidence that a deal is closed: an accepted quote or a paid invoice.
create or replace function public.deal_close_evidence(_company_id uuid, _deal_id uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'accepted_quote_id', (select q.id from public.quotes q join public.quote_acceptances a on a.quote_id = q.id
                           where q.company_id = _company_id and q.deal_id = _deal_id limit 1),
    'paid_invoice_id', (select i.id from public.invoices i join public.quotes q on q.id = i.quote_id
                         where i.company_id = _company_id and q.deal_id = _deal_id and i.status = 'paid' limit 1));
$$;
revoke all on function public.deal_close_evidence(uuid,uuid) from public, anon, authenticated;
grant execute on function public.deal_close_evidence(uuid,uuid) to service_role;
