-- Public offer portal: each company that opts in gets its approved, listed
-- offers on one shared page. A visitor picks one company and asks for that
-- offer; the request goes to that company only, through the same durable
-- intake as website forms.
--
-- Rollback: drop functions portal_request, portal_listings, set_portal_profile,
-- tenant_offers_listing_guard (and its trigger); drop table portal_profiles;
-- alter table tenant_offers drop column public_listed.

alter table public.tenant_offers add column if not exists public_listed boolean not null default false;

-- Putting an offer in public is an owner's or admin's decision, like approving it.
create or replace function public.tenant_offers_listing_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role'
     and new.public_listed is distinct from (case when tg_op = 'UPDATE' then old.public_listed else false end)
     and not public.can_approve_tenant_offers(new.company_id) then
    raise exception 'Only an owner or company admin can change what is public' using errcode = '42501';
  end if;
  return new;
end; $$;
drop trigger if exists tenant_offers_listing_guard on public.tenant_offers;
create trigger tenant_offers_listing_guard before insert or update of public_listed on public.tenant_offers
  for each row execute function public.tenant_offers_listing_guard();

create table if not exists public.portal_profiles (
  company_id uuid primary key references public.companies(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  display_name text not null check (char_length(btrim(display_name)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 600),
  city text not null check (char_length(btrim(city)) between 2 and 80),
  category text not null check (char_length(btrim(category)) between 2 and 60),
  -- Empty means the company has no website; the portal then shows its own page.
  privacy_url text not null default '' check (privacy_url = '' or (privacy_url ~ '^https://' and char_length(privacy_url) <= 500)),
  -- Public: where a visitor writes about their data.
  contact_email text not null check (contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(contact_email) <= 254),
  -- Who is responsible for a visitor's data, as shown on the hosted privacy page.
  cvr_number text not null default '' check (cvr_number = '' or cvr_number ~ '^[0-9]{8}$'),
  postal_address text not null default '' check (char_length(postal_address) <= 200),
  -- When an owner or admin said the hosted privacy text is true for the company.
  privacy_approved_at timestamptz,
  form_id uuid not null references public.inbound_forms(id) on delete cascade,
  published boolean not null default false,
  published_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.portal_profiles enable row level security;
create policy "Members view own portal profile" on public.portal_profiles
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.portal_profiles from anon, authenticated;
revoke all on public.portal_profiles from anon;

create or replace function public.set_portal_profile(
  _display_name text, _description text, _city text, _category text, _privacy_url text, _published boolean, _origin text, _contact_email text,
  _cvr_number text default '', _postal_address text default '', _privacy_approved boolean default false
) returns text language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_user_company_id(auth.uid());
  v_row public.portal_profiles;
  v_name text := btrim(coalesce(_display_name, ''));
  v_slug text;
  v_form uuid;
  v_origins text[];
  v_consent text;
  v_privacy_url text := btrim(coalesce(_privacy_url, ''));
  v_cvr text := regexp_replace(coalesce(_cvr_number, ''), '\s', '', 'g');
  v_address text := btrim(coalesce(_postal_address, ''));
  v_approved_at timestamptz := case when coalesce(_privacy_approved, false) then now() end;
begin
  if v_company is null or not public.can_approve_tenant_offers(v_company) then
    raise exception 'Only an owner or company admin can change what is public' using errcode = '42501';
  end if;
  -- Without a policy of its own, the company must be identified on ours and stand behind the text.
  if _published and v_privacy_url = '' and (v_cvr = '' or v_address = '' or v_approved_at is null) then
    raise exception 'To publish without your own privacy policy, fill in CVR number and address and approve the privacy text' using errcode = '22023';
  end if;
  v_origins := array['https://www.aiagencydanmark.dk', 'https://aiagencydanmark.dk'];
  if lower(coalesce(_origin, '')) ~ '^https://[a-z0-9.-]+(:[0-9]+)?$' and not (lower(_origin) = any(v_origins)) then
    v_origins := v_origins || lower(_origin);
  end if;
  v_consent := 'Jeg beder ' || v_name || ' kontakte mig om denne forespørgsel.';

  select * into v_row from public.portal_profiles where company_id = v_company for update;
  if not found then
    v_slug := btrim(regexp_replace(translate(replace(replace(replace(lower(v_name), 'æ', 'ae'), 'ø', 'oe'), 'å', 'aa'), 'éèüöä', 'eeuoa'), '[^a-z0-9]+', '-', 'g'), '-');
    v_slug := left(coalesce(nullif(v_slug, ''), 'firma'), 60) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    insert into public.inbound_forms(company_id, public_key, name, allowed_origins, consent_version, consent_text, created_by)
      values (v_company, 'frm_' || replace(gen_random_uuid()::text, '-', ''), 'Tilbudsportal', v_origins, 'portal-1', v_consent, auth.uid())
      returning id into v_form;
    insert into public.portal_profiles(company_id, slug, display_name, description, city, category, privacy_url, contact_email, cvr_number, postal_address, privacy_approved_at, form_id, published, published_by)
      values (v_company, v_slug, v_name, btrim(coalesce(_description, '')), btrim(_city), btrim(_category), v_privacy_url, lower(btrim(_contact_email)), v_cvr, v_address, v_approved_at, v_form, _published, auth.uid());
    return v_slug;
  end if;

  update public.inbound_forms set allowed_origins = v_origins, consent_text = v_consent, active = true, updated_at = now() where id = v_row.form_id;
  update public.portal_profiles set display_name = v_name, description = btrim(coalesce(_description, '')), city = btrim(_city),
    category = btrim(_category), privacy_url = v_privacy_url,
    cvr_number = v_cvr, postal_address = v_address, privacy_approved_at = v_approved_at, contact_email = lower(btrim(_contact_email)), published = _published, published_by = auth.uid(), updated_at = now()
   where company_id = v_company;
  return v_row.slug;
end; $$;
revoke all on function public.set_portal_profile(text,text,text,text,text,boolean,text,text,text,text,boolean) from public, anon;
grant execute on function public.set_portal_profile(text,text,text,text,text,boolean,text,text,text,text,boolean) to authenticated;

-- Everything the public sees. Only published companies and listed, approved
-- offers; never the price floor, ids of people, or anything about customers.
create or replace function public.portal_listings(_slug text default null, _offer_id uuid default null)
returns table (slug text, company_name text, company_description text, city text, category text, privacy_url text, contact_email text, consent_text text,
  offer_id uuid, offer_name text, offer_description text, not_included text, price_note text, price_unit text, currency text,
  unit_price_incl_vat numeric, unit_price numeric, vat_rate numeric, cvr_number text, postal_address text)
language sql stable security definer set search_path = public as $$
  select p.slug, p.display_name, p.description, p.city, p.category, p.privacy_url, p.contact_email, f.consent_text,
         o.id, o.name, o.description, o.not_included, o.price_note, o.price_unit, o.currency,
         round(o.unit_price + round(o.unit_price * o.vat_rate / 100, 2), 2), o.unit_price, o.vat_rate,
         -- Only shown with the hosted privacy text, which the company approved.
         case when p.privacy_url = '' then p.cvr_number else '' end,
         case when p.privacy_url = '' then p.postal_address else '' end
    from public.portal_profiles p
    join public.inbound_forms f on f.id = p.form_id and f.active
    join public.tenant_offers o on o.company_id = p.company_id and o.status = 'approved' and o.public_listed
   where p.published and (_slug is null or p.slug = _slug) and (_offer_id is null or o.id = _offer_id)
   order by p.display_name, o.name, o.id;
$$;
revoke all on function public.portal_listings(text,uuid) from public;
grant execute on function public.portal_listings(text,uuid) to anon, authenticated, service_role;

-- A request from the portal. The company, the offer and the price all come from
-- here, never from the browser; the browser's total only has to match.
create or replace function public.portal_request(
  _slug text, _offer_id uuid, _quantity numeric, _expected_total numeric, _preferred_time text,
  _origin text, _ip_hash text, _submission_key text, _fields jsonb, _consent jsonb,
  _honeypot text default null, _elapsed_ms integer default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_profile public.portal_profiles;
  v_form public.inbound_forms;
  v_offer public.tenant_offers;
  v_subtotal numeric; v_total numeric;
  v_email text := lower(trim(coalesce(_fields ->> 'email', '')));
  v_known boolean;
  v_line text;
  v_result jsonb;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_profile from public.portal_profiles where slug = _slug and published;
  if not found then return jsonb_build_object('status', 'unknown_form'); end if;
  select * into v_form from public.inbound_forms where id = v_profile.form_id and active;
  if not found then return jsonb_build_object('status', 'unknown_form'); end if;
  select * into v_offer from public.tenant_offers
    where id = _offer_id and company_id = v_profile.company_id and status = 'approved' and public_listed;
  if not found then return jsonb_build_object('status', 'unknown_form'); end if;
  -- The same limit as quotes, and no more decimals than the page can show.
  if _quantity is null or _quantity <= 0 or _quantity > 10000 or _quantity <> round(_quantity, 2) then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_offer.unit_price is not null then
    v_subtotal := round(v_offer.unit_price * _quantity, 2);
    v_total := v_subtotal + round(v_subtotal * v_offer.vat_rate / 100, 2);
  end if;
  -- Also when a fixed price has become "on request": the visitor saw the old one.
  if _expected_total is distinct from v_total
     and not exists (select 1 from public.inbound_submissions where form_id = v_form.id and submission_key = _submission_key) then
    return jsonb_build_object('status', 'price_changed');
  end if;

  v_line := '[Portal] ' || v_offer.name || ' × ' || trim_scale(_quantity)
    || coalesce(', ' || trim_scale(v_total) || ' ' || v_offer.currency || ' inkl. moms', ', pris efter aftale')
    || coalesce('. Ønsket tidspunkt: ' || nullif(left(btrim(_preferred_time), 200), ''), '');
  v_known := exists (select 1 from public.customers where company_id = v_profile.company_id and normalized_email = v_email);

  v_result := public.ingest_web_form_submission(v_form.public_key, _origin, _ip_hash, _submission_key,
    _fields || jsonb_build_object('message', left(v_line || coalesce(E'\n\n' || nullif(_fields ->> 'message', ''), ''), 4000)),
    -- The portal never asks about marketing, so it can never record a yes.
    _consent || jsonb_build_object('marketing', false), _honeypot, _elapsed_ms);
  if v_result ->> 'status' <> 'accepted' or coalesce((v_result ->> 'duplicate')::boolean, false) then return v_result; end if;

  update public.inbound_submissions set fields = fields || jsonb_build_object('portal', jsonb_build_object(
      'offer_id', v_offer.id, 'quantity', _quantity, 'total', v_total, 'currency', v_offer.currency, 'preferred_time', left(_preferred_time, 200)))
    where id = (v_result ->> 'submission_id')::uuid;
  -- A returning contact keeps where they first came from.
  if not v_known then
    update public.customers set acquisition_detail = 'Tilbudsportal',
        attribution = coalesce(attribution, '{}'::jsonb) || jsonb_build_object('source', 'portal', 'offer_id', v_offer.id)
      where id = (v_result ->> 'customer_id')::uuid and company_id = v_profile.company_id;
  end if;
  -- Tell the sales engine what was asked for, but only for a new contact:
  -- anyone can type someone else's address, and that must not change their sale.
  -- For a known contact the owner sees the request and decides.
  if not v_known then
    update public.sales_journeys set offer_id = v_offer.id, updated_at = now(),
        needs = needs || jsonb_build_object('quantity', jsonb_build_object('value', _quantity, 'source', 'portal:' || (v_result ->> 'submission_id'), 'at', now()))
      where company_id = v_profile.company_id and customer_id = (v_result ->> 'customer_id')::uuid and offer_id is null;
  end if;
  return v_result;
end; $$;
revoke all on function public.portal_request(text,uuid,numeric,numeric,text,text,text,text,jsonb,jsonb,text,integer) from public, anon, authenticated;
grant execute on function public.portal_request(text,uuid,numeric,numeric,text,text,text,text,jsonb,jsonb,text,integer) to service_role;
