-- Leads can have a CVR/VAT number. Keep it when a lead becomes a customer, and
-- use an existing customer in the same company with the same Danish CVR number
-- instead of creating a duplicate. Email and phone are still matched first.
-- Otherwise unchanged from 20260901000002_crm_conversion_hardening.sql.

create or replace function public.convert_lead_to_deal(
  p_lead_id uuid,
  p_deal_name text,
  p_pipeline_stage_id uuid default null,
  p_value numeric default null,
  p_currency text default 'DKK'
)
returns table (
  lead_id uuid,
  customer_id uuid,
  deal_id uuid,
  dedupe_result text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_user_id uuid := auth.uid();
  v_lead public.customers%rowtype;
  v_customer_id uuid;
  v_deal_id uuid;
  v_dedupe text := 'created';
  v_norm_email text;
  v_norm_phone text;
  v_cvr text;
  v_identity_key text;
  v_stage text := 'discovery';
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_company_id := public.get_user_company_id(v_user_id);
  if v_company_id is null then
    raise exception 'No company associated with caller' using errcode = '42501';
  end if;

  if nullif(trim(coalesce(p_deal_name, '')), '') is null then
    raise exception 'Deal name is required' using errcode = '22023';
  end if;

  if coalesce(p_value, 0) < 0 then
    raise exception 'Deal value cannot be negative' using errcode = '22023';
  end if;

  select * into v_lead
  from public.customers
  where id = p_lead_id
    and company_id = v_company_id
    and record_type = 'lead'
  for update;

  if not found then
    raise exception 'Lead not found for this company' using errcode = 'P0002';
  end if;

  if v_lead.conversion_status = 'converted' then
    v_customer_id := v_lead.converted_customer_id;
    v_deal_id := v_lead.converted_deal_id;

    if v_customer_id is null and v_deal_id is not null then
      select d.customer_id into v_customer_id
      from public.deals d
      where d.id = v_deal_id and d.company_id = v_company_id;
    end if;

    if v_customer_id is null or v_deal_id is null then
      raise exception 'Converted lead has an incomplete conversion link' using errcode = 'P0001';
    end if;

    return query select v_lead.id, v_customer_id, v_deal_id, 'already_converted'::text;
    return;
  end if;

  v_norm_email := nullif(lower(trim(coalesce(v_lead.email, ''))), '');
  v_norm_phone := public.normalize_phone_number(v_lead.phone);
  v_identity_key := v_company_id::text || ':' || coalesce(
    case when v_norm_email is not null then 'email:' || v_norm_email end,
    case when v_norm_phone is not null then 'phone:' || v_norm_phone end,
    'lead:' || v_lead.id::text
  );

  -- Locks the canonical identity, not only the lead. Two different leads with
  -- the same email/phone can therefore never race through find-or-create.
  perform pg_advisory_xact_lock(hashtextextended(v_identity_key, 0));

  -- Only Danish CVR numbers (8 digits, with or without DK) identify a company
  -- here. Always locked after the identity lock above, so the order is fixed.
  v_cvr := regexp_replace(
    regexp_replace(upper(coalesce(v_lead.vat_number, '')), '[^0-9A-Z]', '', 'g'),
    '^DK', ''
  );
  if v_cvr !~ '^[0-9]{8}$' then
    v_cvr := null;
  else
    perform pg_advisory_xact_lock(hashtextextended(v_company_id::text || ':cvr:' || v_cvr, 0));
  end if;

  if v_norm_email is not null then
    select c.id into v_customer_id
    from public.customers c
    where c.company_id = v_company_id
      and c.record_type = 'customer'
      and c.normalized_email = v_norm_email
    order by c.created_at, c.id
    limit 1
    for update;
  end if;

  if v_customer_id is null and v_norm_phone is not null then
    select c.id into v_customer_id
    from public.customers c
    where c.company_id = v_company_id
      and c.record_type = 'customer'
      and c.normalized_phone = v_norm_phone
    order by c.created_at, c.id
    limit 1
    for update;
  end if;

  if v_customer_id is null and v_cvr is not null then
    select c.id into v_customer_id
    from public.customers c
    where c.company_id = v_company_id
      and c.record_type = 'customer'
      and c.vat_number is not null
      and regexp_replace(
            regexp_replace(upper(c.vat_number), '[^0-9A-Z]', '', 'g'),
            '^DK', ''
          ) = v_cvr
    order by c.created_at, c.id
    limit 1
    for update;
  end if;

  -- A matched customer is never changed.
  if v_customer_id is not null then
    v_dedupe := 'matched_existing';
  else
    insert into public.customers (
      company_id, created_by, name, email, phone, address, city,
      company_name, industry, record_type, converted_from_lead_id,
      currency, source_id, campaign_id, vat_number
    ) values (
      v_company_id, v_user_id,
      coalesce(nullif(v_lead.name, ''), nullif(v_lead.company_name, ''), 'Customer'),
      v_lead.email, v_lead.phone, v_lead.address, v_lead.city,
      v_lead.company_name, v_lead.industry, 'customer', v_lead.id,
      coalesce(nullif(p_currency, ''), v_lead.currency, 'DKK'),
      v_lead.source_id, v_lead.campaign_id, nullif(trim(v_lead.vat_number), '')
    )
    returning id into v_customer_id;
  end if;

  if p_pipeline_stage_id is not null then
    select ps.name into v_stage
    from public.pipeline_stages ps
    where ps.id = p_pipeline_stage_id and ps.company_id = v_company_id;

    if v_stage is null then
      raise exception 'Pipeline stage not found for this company' using errcode = 'P0002';
    end if;
  end if;

  insert into public.deals (
    company_id, created_by, customer_id, title, value, currency, stage, notes
  ) values (
    v_company_id, v_user_id, v_customer_id, trim(p_deal_name),
    coalesce(p_value, v_lead.value, 0),
    coalesce(nullif(upper(trim(p_currency)), ''), v_lead.currency, 'DKK'),
    v_stage,
    'Converted from lead: ' || v_lead.name || E'\nEmail: ' ||
      coalesce(v_lead.email, 'N/A') || E'\nPhone: ' || coalesce(v_lead.phone, 'N/A')
  )
  returning id into v_deal_id;

  update public.customers
  set status = 'customer',
      conversion_status = 'converted',
      converted_customer_id = v_customer_id,
      converted_deal_id = v_deal_id,
      converted_at = now()
  where id = v_lead.id;

  insert into public.activity_logs (
    user_id, company_id, action_type, entity_type, entity_id, description, metadata
  ) values (
    v_user_id, v_company_id, 'lead_converted', 'lead', v_lead.id,
    'Lead "' || v_lead.name || '" converted to deal',
    jsonb_build_object(
      'customer_id', v_customer_id,
      'deal_id', v_deal_id,
      'dedupe_result', v_dedupe,
      'pipeline_stage_id', p_pipeline_stage_id
    )
  );

  return query select v_lead.id, v_customer_id, v_deal_id, v_dedupe;
end;
$$;

revoke all on function public.convert_lead_to_deal(uuid, text, uuid, numeric, text) from public;
grant execute on function public.convert_lead_to_deal(uuid, text, uuid, numeric, text) to authenticated;
