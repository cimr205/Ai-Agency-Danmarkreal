-- Public offer portal (20261228130000): opt-in, what is public, and that a
-- request reaches exactly one company with a server-computed price.
begin;
select plan(1);

do $$
declare
  v_a uuid; v_b uuid; v_admin uuid; v_member uuid; v_offer uuid; v_other uuid; v_slug text; r jsonb; rejected boolean;
  v_origin constant text := 'https://www.aiagencydanmark.dk';
begin
  insert into public.companies (id, name) values (gen_random_uuid(), 'Portal A') returning id into v_a;
  insert into public.companies (id, name) values (gen_random_uuid(), 'Portal B') returning id into v_b;
  insert into auth.users (id, email) values (gen_random_uuid(), 'pa-'||gen_random_uuid()||'@test.local') returning id into v_admin;
  insert into auth.users (id, email) values (gen_random_uuid(), 'pm-'||gen_random_uuid()||'@test.local') returning id into v_member;
  update public.profiles set company_id = v_a where user_id in (v_admin, v_member);
  delete from public.user_roles where user_id in (v_admin, v_member);
  insert into public.user_roles (user_id, company_id, role) values (v_admin, v_a, 'company_admin'), (v_member, v_a, 'employee');

  -- Seeded as the server: the offer guard refuses approved rows from anyone else.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  insert into public.tenant_offers (company_id, name, status, approved_at, unit_price, min_unit_price, price_unit)
    values (v_a, 'Vinduespudsning', 'approved', now(), 40, 30, 'vindue') returning id into v_offer;
  insert into public.tenant_offers (company_id, name, status, approved_at, unit_price)
    values (v_b, 'Andens ydelse', 'approved', now(), 10) returning id into v_other;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  rejected := false;
  begin
    perform public.set_portal_profile('A', '', 'Roskilde', 'Rengøring', 'https://a.test/p', true, v_origin, 'kontakt@a.test');
  exception when insufficient_privilege then rejected := true;
  end;
  if not rejected then raise exception 'An employee published the company'; end if;
  rejected := false;
  begin
    update public.tenant_offers set public_listed = true where id = v_offer;
  exception when insufficient_privilege then rejected := true;
  end;
  if not rejected then raise exception 'An employee made an offer public'; end if;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  -- Without an own policy: identity and approval of the hosted text are required.
  rejected := false;
  begin
    perform public.set_portal_profile('Ærø Vinduer', 'Vi pudser', 'Roskilde', 'Rengøring', '', true, v_origin, 'kontakt@a.test', '12345678', 'Vej 1, 4000 Roskilde', false);
  exception when invalid_parameter_value then rejected := true;
  end;
  if not rejected then raise exception 'Published with a privacy text nobody approved'; end if;
  v_slug := public.set_portal_profile('Ærø Vinduer', 'Vi pudser', 'Roskilde', 'Rengøring', '', true, v_origin, 'kontakt@a.test', '12 34 56 78', 'Vej 1, 4000 Roskilde', true);
  if v_slug not like 'aeroe-vinduer-%' then raise exception 'slug %', v_slug; end if;
  if exists (select 1 from public.portal_listings(v_slug)) then raise exception 'An unlisted offer was public'; end if;
  update public.tenant_offers set public_listed = true where id = v_offer;
  if (select unit_price_incl_vat from public.portal_listings(v_slug)) <> 50 then raise exception 'price incl. vat'; end if;

  perform set_config('request.jwt.claim.role', 'service_role', true);
  if public.portal_request(v_slug, v_other, 1, 12.5, null, v_origin, 'ip', 'key-other-1', '{"name":"K","email":"k@kunde.test"}', '{"contact":true}')->>'status' <> 'unknown_form' then
    raise exception 'Another company''s offer was accepted';
  end if;
  if public.portal_request(v_slug, v_offer, 10, 1, null, v_origin, 'ip', 'key-price-1', '{"name":"K","email":"k@kunde.test"}', '{"contact":true}')->>'status' <> 'price_changed' then
    raise exception 'A price from the browser was accepted';
  end if;
  r := public.portal_request(v_slug, v_offer, 10, 500, 'fredag', v_origin, 'ip', 'key-real-1', '{"name":"K","email":"k@kunde.test"}', '{"contact":true}');
  if r->>'status' <> 'accepted' or (r->>'company_id')::uuid <> v_a then raise exception 'request: %', r; end if;
  if (select offer_id from public.sales_journeys where company_id = v_a and customer_id = (r->>'customer_id')::uuid) <> v_offer then
    raise exception 'The sales engine was not told the offer';
  end if;
  if (select (fields->'portal'->>'total')::numeric from public.inbound_submissions where id = (r->>'submission_id')::uuid) <> 500 then
    raise exception 'The price snapshot is missing';
  end if;
  if exists (select 1 from public.customers where company_id = v_b) then raise exception 'The other company received the lead'; end if;
  if (public.portal_request(v_slug, v_offer, 10, 500, 'fredag', v_origin, 'ip', 'key-real-1', '{"name":"K","email":"k@kunde.test"}', '{"contact":true}')->>'duplicate') <> 'true' then
    raise exception 'A replay made a second request';
  end if;

  -- Someone typing a known contact's address must not rewrite their sale.
  update public.sales_journeys set offer_id = null, needs = '{}'::jsonb where company_id = v_a;
  r := public.portal_request(v_slug, v_offer, 3, 150, null, v_origin, 'ip', 'key-known-1', '{"name":"X","email":"k@kunde.test"}', '{"contact":true,"marketing":true}');
  if r->>'status' <> 'accepted' then raise exception 'known contact: %', r; end if;
  if exists (select 1 from public.sales_journeys where company_id = v_a and offer_id is not null) then raise exception 'A known contact''s journey was changed'; end if;
  if (select (consent->>'marketing')::boolean from public.inbound_submissions where id = (r->>'submission_id')::uuid) then raise exception 'Marketing consent was invented'; end if;

  update public.portal_profiles set privacy_url = 'https://a.test/p' where company_id = v_a;
  if exists (select 1 from public.portal_listings(v_slug) where cvr_number <> '' or postal_address <> '') then
    raise exception 'Identity for the hosted text was public with an own policy';
  end if;

  update public.tenant_offers set status = 'withdrawn' where id = v_offer;
  if exists (select 1 from public.portal_listings(v_slug)) then raise exception 'A withdrawn offer stayed public'; end if;

  if has_table_privilege('anon', 'public.portal_profiles', 'select')
     or has_function_privilege('anon', 'public.portal_request(text,uuid,numeric,numeric,text,text,text,text,jsonb,jsonb,text,integer)', 'execute') then
    raise exception 'anon can reach more than the listing';
  end if;
end $$;

select pass('opt-in portal: public listing and a request to one company only');
select * from finish();
rollback;
