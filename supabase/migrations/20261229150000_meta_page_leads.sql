-- Meta Lead Ads are routed by Facebook Page. The ad account is optional
-- attribution: a customer may have none or several, and a lead form can collect
-- only a phone number.

alter table public.meta_webhook_sources alter column ad_account_id drop not null;
alter table public.meta_webhook_sources drop constraint if exists meta_webhook_sources_ad_account_id_fkey;
alter table public.meta_webhook_sources add constraint meta_webhook_sources_ad_account_id_fkey
  foreign key (ad_account_id) references public.meta_ad_accounts(id) on delete set null;

create or replace function public.ingest_meta_lead(
  p_company_id uuid, p_account_id uuid, p_external_lead_id text,
  p_name text, p_email text, p_phone text default null,
  p_campaign_id text default null, p_adset_id text default null,
  p_ad_id text default null, p_form_id text default null,
  p_created_at timestamptz default now(), p_raw jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_event_id uuid; v_contact public.customers%rowtype; v_identity public.external_identities;
  v_matches integer; v_rules jsonb; v_owner uuid;
  v_campaign uuid; v_adset uuid; v_ad uuid; v_creative uuid;
  v_email text := nullif(lower(trim(coalesce(p_email,''))), '');
  v_phone text := public.normalize_phone_number(p_phone);
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_external_lead_id,'')), '') is null then raise exception 'Meta lead id required' using errcode = '22023'; end if;
  if p_account_id is not null and not exists (select 1 from public.meta_ad_accounts where id=p_account_id and company_id=p_company_id) then
    raise exception 'Meta account does not belong to workspace' using errcode = '42501';
  end if;

  -- One provider lead is resolved at a time. Concurrent sync/webhook delivery
  -- therefore reuses the committed identity instead of racing contact creation.
  perform pg_advisory_xact_lock(hashtextextended(
    p_company_id::text || ':meta:lead:' || p_external_lead_id, 0
  ));

  select * into v_identity from public.external_identities
    where company_id=p_company_id and provider='meta'
      and external_entity_type='lead' and external_entity_id=p_external_lead_id
    limit 1;
  if found then return jsonb_build_object('entity_id',v_identity.entity_id,'entity_type',v_identity.entity_type,'idempotent_replay',true); end if;

  select count(*) into v_matches from public.customers
    where company_id=p_company_id and ((v_email is not null and normalized_email=v_email) or (v_phone is not null and normalized_phone=v_phone));
  if v_matches = 1 then
    select * into v_contact from public.customers
      where company_id=p_company_id and ((v_email is not null and normalized_email=v_email) or (v_phone is not null and normalized_phone=v_phone)) limit 1;
  elsif v_matches > 1 then
    v_event_id := public.emit_workspace_event(p_company_id,'marketing.lead_received','meta','lead',null,
      jsonb_build_object('external_lead_id',p_external_lead_id,'identity_resolution','ambiguous','campaign_id',p_campaign_id,'adset_id',p_adset_id,'ad_id',p_ad_id,'form_id',p_form_id),
      null,'meta:lead:'||p_external_lead_id,p_external_lead_id,null,null,1,p_created_at);
    return jsonb_build_object('event_id',v_event_id,'idempotent_replay',false,'ambiguous_identity',true);
  else
    insert into public.customers(company_id,name,email,phone,record_type,status,created_by,acquisition_source,acquisition_detail,source_event_id,attribution)
    values(p_company_id,coalesce(nullif(trim(p_name),''),v_email,v_phone,'Meta lead'),coalesce(v_email,''),p_phone,'lead','new',null,'meta','lead_form',null,
      jsonb_build_object('account_id',p_account_id,'campaign_id',p_campaign_id,'adset_id',p_adset_id,'ad_id',p_ad_id,'form_id',p_form_id,'raw',p_raw))
    returning * into v_contact;
  end if;

  v_event_id := public.emit_workspace_event(
    p_company_id,'marketing.lead_received','meta',v_contact.record_type,v_contact.id::text,
    jsonb_build_object('external_lead_id',p_external_lead_id,'campaign_id',p_campaign_id,'adset_id',p_adset_id,'ad_id',p_ad_id,'form_id',p_form_id),
    null,'meta:lead:'||p_external_lead_id,p_external_lead_id,null,null,1,p_created_at);

  select * into v_identity from public.resolve_external_identity(p_company_id,null,'meta',coalesce(p_account_id::text,'page'),'lead',p_external_lead_id,v_contact.record_type,v_contact.id,p_raw);
  select id into v_campaign from public.meta_campaigns where company_id=p_company_id and meta_campaign_id=p_campaign_id;
  select id into v_adset from public.meta_ad_sets where company_id=p_company_id and meta_ad_set_id=p_adset_id;
  select id,creative_id into v_ad,v_creative from public.meta_ads where company_id=p_company_id and meta_ad_id=p_ad_id;
  if v_campaign is not null then perform public.link_business_entities(p_company_id,v_contact.record_type,v_contact.id,'attributed_to','meta_campaign',v_campaign,v_event_id,'{}'); end if;
  if v_adset is not null then perform public.link_business_entities(p_company_id,v_contact.record_type,v_contact.id,'attributed_to','meta_adset',v_adset,v_event_id,'{}'); end if;
  if v_ad is not null then perform public.link_business_entities(p_company_id,v_contact.record_type,v_contact.id,'attributed_to','meta_ad',v_ad,v_event_id,'{}'); end if;
  if v_creative is not null then perform public.link_business_entities(p_company_id,v_contact.record_type,v_contact.id,'attributed_to','meta_creative',v_creative,v_event_id,'{}'); end if;

  select automation_rules into v_rules from public.companies where id=p_company_id;
  v_owner := nullif(v_rules#>>'{meta_lead_followup,owner_id}','')::uuid;
  if v_owner is not null and exists(select 1 from public.profiles where user_id=v_owner and company_id=p_company_id) then
    update public.customers set owner_id=v_owner where id=v_contact.id and record_type='lead';
  end if;
  update public.customers set source_event_id=coalesce(source_event_id,v_event_id),
    acquisition_source=coalesce(acquisition_source,'meta'), attribution=attribution||jsonb_build_object('campaign_id',p_campaign_id,'adset_id',p_adset_id,'ad_id',p_ad_id,'form_id',p_form_id)
    where id=v_contact.id and company_id=p_company_id;
  return jsonb_build_object('entity_id',v_contact.id,'entity_type',v_contact.record_type,'event_id',v_event_id,'idempotent_replay',false,'ambiguous_identity',false);
end; $$;
revoke all on function public.ingest_meta_lead(uuid,uuid,text,text,text,text,text,text,text,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_meta_lead(uuid,uuid,text,text,text,text,text,text,text,text,timestamptz,jsonb) to service_role;

-- A Page is claimed in both routing tables or in neither. Two workspaces that
-- connect the same Page at once are serialised, and the second one gets false.
create or replace function public.claim_meta_page(
  p_company_id uuid, p_connection_id uuid, p_page_id text,
  p_page_name text, p_token_ciphertext text, p_token_iv text
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('meta-page:' || p_page_id, 0));
  if exists (select 1 from public.meta_pages where page_id = p_page_id and company_id <> p_company_id)
     or exists (select 1 from public.meta_webhook_sources where page_id = p_page_id and company_id <> p_company_id) then
    return false;
  end if;
  insert into public.meta_pages (company_id, meta_connection_id, page_id, page_name, page_access_token_ciphertext, page_token_iv)
  values (p_company_id, p_connection_id, p_page_id, p_page_name, p_token_ciphertext, p_token_iv)
  on conflict (page_id) do update set
    meta_connection_id = excluded.meta_connection_id, page_name = excluded.page_name,
    page_access_token_ciphertext = excluded.page_access_token_ciphertext, page_token_iv = excluded.page_token_iv,
    leadgen_subscribed = false, updated_at = now();
  insert into public.meta_webhook_sources (company_id, meta_connection_id, page_id)
  values (p_company_id, p_connection_id, p_page_id)
  on conflict (page_id) do update set meta_connection_id = excluded.meta_connection_id;
  return true;
end; $$;
revoke all on function public.claim_meta_page(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_meta_page(uuid,uuid,text,text,text,text) to service_role;
