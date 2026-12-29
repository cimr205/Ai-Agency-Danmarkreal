-- At most one payable Stripe Checkout link per invoice, shared by the app and
-- the sales engine, and closed when the invoice changes by any path.
--
-- A link is reserved here before Stripe is called and its URL is handed out
-- only after attach succeeds. So a reservation that never got that far can
-- simply be dropped: nobody has its link. A link that was handed out stays
-- until Stripe confirms it expired, or, if the customer completed it, until
-- that money is booked or the bank debit fails (settle_invoice_checkout). Time
-- alone releases nothing: a debit under way outlives the session's expiry.
--
-- Rollback: drop triggers trg_checkouts_on_invoice, trg_checkouts_on_payment;
-- drop functions invalidate_invoice_checkouts, trg_checkouts_on_invoice,
-- trg_checkouts_on_payment, reserve_invoice_checkout, attach_invoice_checkout,
-- claim_checkout_closures, finish_checkout_closure,
-- settle_invoice_checkout; drop table invoice_checkouts.
-- Deploy the previous create-invoice-checkout and journey-tick first.

create table public.invoice_checkouts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  -- No foreign key: a deleted invoice's link must still be closed at Stripe.
  invoice_id uuid not null,
  origin text not null check (origin in ('app', 'engine')),
  account text not null,
  amount numeric(15,2) not null check (amount > 0),
  session_id text,
  url text,
  expires_at timestamptz not null,
  state text not null default 'creating' check (state in ('creating', 'open', 'closing', 'closed')),
  attempts integer not null default 0,
  last_error text,
  claimed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index invoice_checkouts_one_active on public.invoice_checkouts (invoice_id) where state <> 'closed';
create index invoice_checkouts_closing on public.invoice_checkouts (claimed_until) where state = 'closing';
alter table public.invoice_checkouts enable row level security;
revoke all on public.invoice_checkouts from anon, authenticated;
grant all on public.invoice_checkouts to service_role;

-- Returns {status: 'create'|'reuse'|'close'|'busy'|'unpayable', ...}.
create or replace function public.reserve_invoice_checkout(_company_id uuid, _invoice_id uuid, _origin text, _account text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row public.invoice_checkouts; v_due numeric; v_id uuid; v_expires timestamptz := now() + interval '23 hours';
begin
  perform 1 from public.invoices where id = _invoice_id and company_id = _company_id for update;
  if not found then return jsonb_build_object('status', 'unpayable'); end if;
  v_due := public.invoice_outstanding(_invoice_id);

  update public.invoice_checkouts set state = 'closed', updated_at = now()
   where invoice_id = _invoice_id and state <> 'closed'
     and state = 'creating' and created_at < now() - interval '2 minutes';
  select * into v_row from public.invoice_checkouts where invoice_id = _invoice_id and state <> 'closed';
  if found then
    if v_row.state = 'creating' then return jsonb_build_object('status', 'busy'); end if;
    if v_row.state = 'open' and v_row.origin = _origin and v_row.account = _account and v_row.amount = v_due
       and v_row.expires_at > now() + interval '1 hour' then
      return jsonb_build_object('status', 'reuse', 'id', v_row.id, 'session_id', v_row.session_id, 'url', v_row.url,
        'account', v_row.account, 'amount', v_row.amount, 'expires_at', v_row.expires_at);
    end if;
    update public.invoice_checkouts set state = 'closing', updated_at = now() where id = v_row.id;
    return jsonb_build_object('status', 'close', 'id', v_row.id, 'session_id', v_row.session_id, 'account', v_row.account);
  end if;

  if coalesce(v_due, 0) <= 0 then return jsonb_build_object('status', 'unpayable'); end if;
  insert into public.invoice_checkouts(company_id, invoice_id, origin, account, amount, expires_at)
    values (_company_id, _invoice_id, _origin, _account, v_due, v_expires) returning id into v_id;
  return jsonb_build_object('status', 'create', 'id', v_id, 'amount', v_due, 'account', _account, 'expires_at', v_expires);
end; $$;

-- False means the invoice changed while Stripe was being asked: do not hand out the link.
create or replace function public.attach_invoice_checkout(_id uuid, _session_id text, _url text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_row public.invoice_checkouts; v_ok boolean;
begin
  select * into v_row from public.invoice_checkouts where id = _id;
  if not found then return false; end if;
  perform 1 from public.invoices where id = v_row.invoice_id for update;
  select * into v_row from public.invoice_checkouts where id = _id for update;
  v_ok := v_row.state = 'creating' and public.invoice_outstanding(v_row.invoice_id) = v_row.amount;
  update public.invoice_checkouts set session_id = _session_id, url = _url,
     state = case when v_ok then 'open' when state = 'closed' then 'closed' else 'closing' end, updated_at = now() where id = _id;
  return coalesce(v_ok, false);
end; $$;

create or replace function public.claim_checkout_closures(_limit integer default 20, _invoice_id uuid default null)
returns table(id uuid, account text, session_id text)
language sql security definer set search_path = public as $$
  update public.invoice_checkouts c set claimed_until = now() + interval '1 minute', attempts = c.attempts + 1
   where c.id in (select q.id from public.invoice_checkouts q
                   where q.state = 'closing' and q.session_id is not null
                     and (q.claimed_until is null or q.claimed_until < now())
                     and (_invoice_id is null or q.invoice_id = _invoice_id)
                   order by q.updated_at limit greatest(1, least(_limit, 100)) for update skip locked)
  returning c.id, c.account, c.session_id;
$$;

-- A failed closure keeps blocking a new link and is retried with backoff.
create or replace function public.finish_checkout_closure(_id uuid, _closed boolean, _error text default null)
returns void language sql security definer set search_path = public as $$
  update public.invoice_checkouts set
    state = case when _closed then 'closed' else state end,
    claimed_until = case when _closed then null else now() + make_interval(mins => least(attempts, 30)) end,
    last_error = left(_error, 500), updated_at = now()
  where id = _id;
$$;

-- Stripe's outcome for a completed session is in the books: nothing is pending.
create or replace function public.settle_invoice_checkout(_session_id text)
returns void language sql security definer set search_path = public as $$
  update public.invoice_checkouts set state = 'closed', claimed_until = null, updated_at = now()
  where session_id = _session_id and state <> 'closed';
$$;

-- The link asks for an amount; once that is no longer what is owed, it must go.
create or replace function public.invalidate_invoice_checkouts(_invoice_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.invoice_checkouts set
    state = case state when 'open' then 'closing' else 'closed' end, claimed_until = null, updated_at = now()
  where invoice_id = _invoice_id and state in ('creating', 'open')
    and amount is distinct from nullif(coalesce(public.invoice_outstanding(_invoice_id), 0), 0);
$$;

create or replace function public.trg_checkouts_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.invalidate_invoice_checkouts(old.id);
  return null;
end; $$;
create trigger trg_checkouts_on_invoice after update of status, amount, voided_at or delete on public.invoices
  for each row execute function public.trg_checkouts_on_invoice();

create or replace function public.trg_checkouts_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then perform public.invalidate_invoice_checkouts(old.invoice_id); end if;
  if tg_op <> 'DELETE' then perform public.invalidate_invoice_checkouts(new.invoice_id); end if;
  return null;
end; $$;
create trigger trg_checkouts_on_payment after insert or update or delete on public.payments
  for each row execute function public.trg_checkouts_on_payment();

do $$
declare f text;
begin
  foreach f in array array['reserve_invoice_checkout(uuid,uuid,text,text)', 'attach_invoice_checkout(uuid,text,text)',
    'claim_checkout_closures(integer,uuid)', 'finish_checkout_closure(uuid,boolean,text)', 'settle_invoice_checkout(text)', 'invalidate_invoice_checkouts(uuid)',
    'trg_checkouts_on_invoice()', 'trg_checkouts_on_payment()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
