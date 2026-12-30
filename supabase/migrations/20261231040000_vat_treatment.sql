-- The user chooses how VAT is treated on a quote or invoice. NULL means "not
-- chosen" (every row written before this, and server-side drafts).
--
-- Rollback: drop triggers trg_inherit_invoice_vat, trg_protect_quote_vat,
-- trg_protect_invoice_vat, trg_reverse_charge_needs_vat_number, both
-- trg_reverse_charge_note and their functions; drop the *_vat_treatment_check
-- and *_vat_note_length constraints; recreate quote_content_hash (20261230010000) and
-- get_quote_by_token_checked (the body of 20261230010000 get_quote_by_token).
-- The columns can stay.

alter table public.quotes add column if not exists vat_treatment text;
alter table public.quotes add column if not exists vat_note text;
alter table public.invoices add column if not exists vat_treatment text;
-- At 0 % the amounts cannot tell whether the lines were typed including VAT.
-- NULL (rows written before this) is derived from the amounts.
alter table public.invoices add column if not exists prices_include_vat boolean;

-- A named treatment fixes the rate; 'custom' allows any.
alter table public.quotes add constraint quotes_vat_note_length check (char_length(vat_note) <= 600);
alter table public.quotes add constraint quotes_vat_treatment_check check (
  vat_treatment is null or (vat_treatment = 'custom' and coalesce(vat_rate between 0 and 100, false))
  or (vat_treatment = 'dk' and vat_rate is not distinct from 25)
  or (vat_treatment in ('reverse_charge', 'export', 'exempt') and vat_rate is not distinct from 0));
alter table public.invoices add constraint invoices_vat_note_length check (char_length(vat_note) <= 600);
alter table public.invoices add constraint invoices_vat_treatment_check check (
  vat_treatment is null or (vat_treatment = 'custom' and coalesce(vat_rate between 0 and 100, false))
  or (vat_treatment = 'dk' and vat_rate is not distinct from 25)
  or (vat_treatment in ('reverse_charge', 'export', 'exempt') and vat_rate is not distinct from 0));

-- Both ways of turning a quote into an invoice keep the quote's treatment.
create or replace function public.inherit_invoice_vat()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_q public.quotes;
begin
  if new.quote_id is null or new.vat_treatment is not null then return new; end if;
  select * into v_q from public.quotes where id = new.quote_id and company_id = new.company_id;
  if found and v_q.vat_rate is not distinct from new.vat_rate then
    new.vat_treatment := v_q.vat_treatment;
    new.vat_note := coalesce(new.vat_note, v_q.vat_note);
  end if;
  return new;
end; $$;
revoke all on function public.inherit_invoice_vat() from public, anon, authenticated;
create trigger trg_inherit_invoice_vat before insert on public.invoices
  for each row execute function public.inherit_invoice_vat();

create or replace function public.protect_quote_vat()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'accepted' and row(new.vat_treatment, new.vat_note)
     is distinct from row(old.vat_treatment, old.vat_note) then
    raise exception 'The terms of an accepted quote cannot be changed' using errcode = '55000';
  end if;
  return new;
end; $$;
revoke all on function public.protect_quote_vat() from public, anon, authenticated;
create trigger trg_protect_quote_vat before update on public.quotes
  for each row execute function public.protect_quote_vat();

create or replace function public.protect_invoice_vat()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status::text <> 'draft' and row(new.vat_treatment, new.prices_include_vat)
     is distinct from row(old.vat_treatment, old.prices_include_vat) then
    raise exception 'The content of an issued invoice cannot be changed' using errcode = '55000';
  end if;
  return new;
end; $$;
revoke all on function public.protect_invoice_vat() from public, anon, authenticated;
create trigger trg_protect_invoice_vat before update on public.invoices
  for each row execute function public.protect_invoice_vat();

-- Reverse charge is only valid towards a VAT-registered buyer, so the invoice
-- cannot leave draft without the buyer's VAT number.
create or replace function public.reverse_charge_needs_vat_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.vat_treatment = 'reverse_charge' and new.status::text not in ('draft', 'cancelled')
     and (tg_op = 'INSERT' or old.status::text = 'draft')
     and not exists (select 1 from public.customers c
                      where c.id = new.customer_id and c.company_id = new.company_id
                        and c.vat_number ~ '[^[:space:]]') then
    raise exception 'Reverse charge needs the customer''s VAT number' using errcode = '23514';
  end if;
  return new;
end; $$;
revoke all on function public.reverse_charge_needs_vat_number() from public, anon, authenticated;
create trigger trg_reverse_charge_needs_vat_number before insert or update on public.invoices
  for each row execute function public.reverse_charge_needs_vat_number();

-- The reverse-charge wording is required on the document. The user's own text
-- is kept, with the wording in front when it does not already contain it.
create or replace function public.keep_reverse_charge_note()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.vat_treatment = 'reverse_charge'
     and coalesce(new.vat_note, '') !~* '(reverse charge|omvendt betalingspligt|steuerschuldnerschaft)' then
    new.vat_note := concat_ws('. ', 'Omvendt betalingspligt / Reverse charge', nullif(trim(new.vat_note), ''));
  end if;
  return new;
end; $$;
revoke all on function public.keep_reverse_charge_note() from public, anon, authenticated;
-- The names sort after the protect triggers, so those reject changes to fixed records first.
create trigger trg_reverse_charge_note before insert or update on public.quotes
  for each row execute function public.keep_reverse_charge_note();
create trigger trg_reverse_charge_note before insert or update on public.invoices
  for each row execute function public.keep_reverse_charge_note();

-- Acceptance evidence covers the treatment. Quotes without one hash as before,
-- so links already sent keep working.
create or replace function public.quote_content_hash(_q public.quotes)
returns text language sql immutable set search_path = public as $$
  select encode(extensions.digest(
    coalesce(_q.lines::text, '') || '|' || coalesce(_q.subtotal::text, '') || '|' || coalesce(_q.vat_amount::text, '') || '|' ||
    coalesce(_q.total::text, '') || '|' || coalesce(_q.valid_until::text, '') || '|' || coalesce(_q.title, '') ||
    case when _q.currency <> 'DKK' then '|' || _q.currency else '' end ||
    case when _q.vat_treatment is not null or _q.vat_note is not null
         then '|vat:' || coalesce(_q.vat_treatment, '') || '|' || coalesce(_q.vat_rate::text, '') || '|' || coalesce(_q.vat_note, '') else '' end, 'sha256'), 'hex');
$$;

-- The customer sees the rate and the explanation before accepting.
create or replace function public.get_quote_by_token_checked(_token_hash text)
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
    'vat_amount', v_quote.vat_amount, 'total', v_quote.total, 'valid_until', v_quote.valid_until,
    'currency', v_quote.currency, 'vat_rate', v_quote.vat_rate, 'vat_note', v_quote.vat_note);
end; $$;
revoke all on function public.get_quote_by_token_checked(text) from public, anon, authenticated, service_role;
