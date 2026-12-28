-- AI-drafted quotes from approved offers. An offer gets a structured list
-- price and an optional floor price; changing either sends the offer back
-- to draft like any other edit. The AI may only quote approved offers with a
-- price, never below the floor, with a discount the owner's permission
-- allows (checked by the policy engine via discount_pct). The quote is a
-- draft; sending it and the customer's acceptance are separate steps.
--
-- Rollback: drop function ai_create_quote; delete from ai_action_catalog
-- where action_name = 'quote.create'; alter table tenant_offers drop column
-- unit_price, min_unit_price, price_unit, currency, vat_rate; restore the
-- previous tenant_offers_guard from 20261202120000_tenant_offers.sql.

alter table public.tenant_offers
  add column if not exists unit_price numeric(12,2) check (unit_price is null or unit_price >= 0),
  add column if not exists min_unit_price numeric(12,2) check (min_unit_price is null or min_unit_price >= 0),
  add column if not exists price_unit text check (price_unit is null or char_length(price_unit) <= 40),
  add column if not exists currency text not null default 'DKK' check (currency ~ '^[A-Z]{3}$'),
  add column if not exists vat_rate numeric(5,2) not null default 25 check (vat_rate between 0 and 100);

alter table public.tenant_offers drop constraint if exists tenant_offers_floor_below_price;
alter table public.tenant_offers add constraint tenant_offers_floor_below_price
  check (min_unit_price is null or unit_price is null or min_unit_price <= unit_price);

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
    or new.unit_price is distinct from old.unit_price or new.min_unit_price is distinct from old.min_unit_price
    or new.price_unit is distinct from old.price_unit or new.currency is distinct from old.currency
    or new.vat_rate is distinct from old.vat_rate
  ) then
    -- Edited content, including prices, has not been approved.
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

insert into public.ai_action_catalog
  (action_name, category, risk, autonomy, resource_field, amount_field, discount_field, requires_frequency_cap, sensitive_scope, description_key)
values ('quote.create', 'finance', 'high', 'grantable', 'offer_id', null, 'discount_pct', true, null, 'quoteCreate')
on conflict (action_name) do update set category = excluded.category, risk = excluded.risk, autonomy = excluded.autonomy,
  resource_field = excluded.resource_field, amount_field = excluded.amount_field, discount_field = excluded.discount_field,
  requires_frequency_cap = excluded.requires_frequency_cap, description_key = excluded.description_key, updated_at = now();

create or replace function public.ai_create_quote(
  _company_id uuid, _actor uuid, _offer_id uuid, _quantity numeric,
  _discount_pct numeric default 0, _customer_id uuid default null, _deal_id uuid default null, _valid_days integer default 30
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_offer public.tenant_offers;
  v_discount numeric := coalesce(_discount_pct, 0);
  v_unit numeric;
  v_subtotal numeric;
  v_vat numeric;
  v_quote_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where user_id = _actor and company_id = _company_id) then
    raise exception 'Actor does not belong to workspace' using errcode = '42501';
  end if;
  select * into v_offer from public.tenant_offers where id = _offer_id and company_id = _company_id;
  if not found or v_offer.status <> 'approved' then
    raise exception 'Only an approved offer can be quoted' using errcode = '55000';
  end if;
  if v_offer.unit_price is null then
    raise exception 'The offer has no approved price' using errcode = '55000';
  end if;
  if _quantity is null or _quantity <= 0 or _quantity > 10000 then
    raise exception 'Quantity must be between 0 and 10000' using errcode = '22023';
  end if;
  if v_discount < 0 or v_discount > 100 then raise exception 'Invalid discount' using errcode = '22023'; end if;
  v_unit := round(v_offer.unit_price * (1 - v_discount / 100), 2);
  if v_offer.min_unit_price is not null and v_unit < v_offer.min_unit_price then
    raise exception 'The price would be below the approved floor' using errcode = '55000';
  end if;
  if _customer_id is not null and not exists (select 1 from public.customers where id = _customer_id and company_id = _company_id) then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;
  if _deal_id is not null and not exists (select 1 from public.deals where id = _deal_id and company_id = _company_id) then
    raise exception 'Deal not found' using errcode = 'P0002';
  end if;

  v_subtotal := round(v_unit * _quantity, 2);
  v_vat := round(v_subtotal * v_offer.vat_rate / 100, 2);
  insert into public.quotes(company_id, created_by, title, status, customer_id, deal_id, lines, subtotal, vat_rate, vat_amount, total, valid_until, notes)
  values (_company_id, _actor, v_offer.name, 'draft', _customer_id, _deal_id,
          jsonb_build_array(jsonb_build_object('description', v_offer.name, 'quantity', _quantity, 'unit', v_offer.price_unit,
            'list_price', v_offer.unit_price, 'discount_pct', v_discount, 'unit_price', v_unit, 'total', v_subtotal, 'offer_id', v_offer.id)),
          v_subtotal, v_offer.vat_rate, v_vat, v_subtotal + v_vat,
          current_date + greatest(1, least(coalesce(_valid_days, 30), 90)),
          'Udarbejdet af AI ud fra godkendt ydelse og pris.')
  returning id into v_quote_id;
  return jsonb_build_object('quote_id', v_quote_id, 'status', 'draft', 'unit_price', v_unit, 'subtotal', v_subtotal,
                            'vat_amount', v_vat, 'total', v_subtotal + v_vat, 'currency', v_offer.currency);
end; $$;
revoke all on function public.ai_create_quote(uuid,uuid,uuid,numeric,numeric,uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_create_quote(uuid,uuid,uuid,numeric,numeric,uuid,uuid,integer) to service_role;
