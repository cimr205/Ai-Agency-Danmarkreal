-- Production had lost the table, column and function restrictions that earlier
-- migrations declare (all recorded as applied). This re-states them, closes the
-- remaining ways into another tenant, and verifies the result. Idempotent.

-- 1. Table and column privileges
revoke select, insert, update, delete on public.access_code_attempts from anon, authenticated;
revoke select, insert, update, delete on public.access_code_redemptions from anon, authenticated;
revoke insert, update, delete on public.ai_action_catalog from anon, authenticated;
revoke insert, update, delete on public.ai_action_policies from anon, authenticated;
revoke insert, update, delete on public.ai_action_policy_revisions from anon, authenticated;
revoke insert, update, delete on public.ai_budgets from authenticated;
revoke select, insert, update, delete on public.ai_budgets from anon;
revoke insert, update, delete on public.ai_company_memory from anon, authenticated;
revoke insert, update, delete on public.ai_company_memory_versions from anon, authenticated;
revoke insert, update, delete on public.ai_usage_events from authenticated;
revoke select, insert, update, delete on public.ai_usage_events from anon;
revoke insert, update, delete on public.booking_settings from authenticated;
revoke select, insert, update, delete on public.booking_settings from anon;
revoke insert, update, delete on public.business_analyses from anon, authenticated;
revoke insert, update, delete on public.calendar_busy_blocks from authenticated;
revoke select, insert, update, delete on public.calendar_busy_blocks from anon;
revoke select, update, delete on public.client_error_reports from anon, authenticated;
revoke select, insert, update, delete on public.company_lookup_cache from anon, authenticated;
revoke insert, update, delete on public.contact_bases from authenticated;
revoke select, insert, update, delete on public.contact_bases from anon;
revoke insert, update, delete on public.control_room_requests from authenticated;
revoke select, insert, update, delete on public.control_room_requests from anon;
revoke select on public.dinero_connections from authenticated;
revoke select on public.economic_connections from authenticated;
revoke select on public.email_accounts from anon, authenticated;
revoke update on public.employee_profiles from anon, authenticated;
revoke insert, update, delete on public.growth_activity_events from anon, authenticated;
revoke insert, update, delete on public.growth_analytics_connections from authenticated;
revoke select, insert, update, delete on public.growth_analytics_connections from anon;
revoke insert, update, delete on public.growth_approval_requests from anon, authenticated;
revoke insert, update, delete on public.growth_audit_log from anon, authenticated;
revoke insert, update, delete on public.growth_budget_days from anon, authenticated;
revoke insert, update, delete on public.growth_budgets from anon, authenticated;
revoke insert, update, delete on public.growth_ga4_daily from authenticated;
revoke select, insert, update, delete on public.growth_ga4_daily from anon;
revoke insert, update, delete on public.growth_ga4_landing_daily from authenticated;
revoke select, insert, update, delete on public.growth_ga4_landing_daily from anon;
revoke insert, update, delete on public.growth_gsc_daily from authenticated;
revoke select, insert, update, delete on public.growth_gsc_daily from anon;
revoke insert, update, delete on public.growth_gsc_query_page_daily from authenticated;
revoke select, insert, update, delete on public.growth_gsc_query_page_daily from anon;
revoke insert, update, delete on public.growth_learning_records from anon, authenticated;
revoke insert, update, delete on public.growth_mission_updates from anon, authenticated;
revoke insert, update, delete on public.growth_missions from anon, authenticated;
revoke insert, update, delete on public.growth_model_usage from anon, authenticated;
revoke insert, update, delete on public.growth_reports from anon, authenticated;
revoke insert, update, delete on public.growth_seo_changes from authenticated;
revoke select, insert, update, delete on public.growth_seo_changes from anon;
revoke insert, update, delete on public.growth_seo_drafts from authenticated;
revoke select, insert, update, delete on public.growth_seo_drafts from anon;
revoke insert, update, delete on public.growth_seo_findings from authenticated;
revoke select, insert, update, delete on public.growth_seo_findings from anon;
revoke insert, update, delete on public.growth_seo_pages from authenticated;
revoke select, insert, update, delete on public.growth_seo_pages from anon;
revoke insert, update, delete on public.growth_seo_recommendations from authenticated;
revoke select, insert, update, delete on public.growth_seo_recommendations from anon;
revoke insert, update, delete on public.growth_seo_reports from authenticated;
revoke select, insert, update, delete on public.growth_seo_reports from anon;
revoke insert, update, delete on public.growth_seo_runs from authenticated;
revoke select, insert, update, delete on public.growth_seo_runs from anon;
revoke insert, update, delete on public.growth_seo_sites from authenticated;
revoke select, insert, update, delete on public.growth_seo_sites from anon;
revoke insert, update, delete on public.growth_seo_tasks from authenticated;
revoke select, insert, update, delete on public.growth_seo_tasks from anon;
revoke insert, update, delete on public.growth_strategies from authenticated;
revoke select, insert, update, delete on public.growth_strategies from anon;
revoke insert, update, delete on public.growth_tasks from anon, authenticated;
revoke insert, update, delete on public.inbound_forms from authenticated;
revoke select, insert, update, delete on public.inbound_forms from anon;
revoke insert, update, delete on public.inbound_submissions from authenticated;
revoke select, insert, update, delete on public.inbound_submissions from anon;
revoke select, insert, update, delete on public.invoice_checkouts from anon, authenticated;
revoke insert, update, delete on public.leads from authenticated;
revoke select, insert, update, delete on public.leads from anon;
revoke insert, update, delete on public.meetings from authenticated;
revoke select, insert, update, delete on public.meetings from anon;
revoke insert, update, delete on public.meta_campaign_publish_jobs from authenticated;
revoke select, insert, update, delete on public.meta_campaign_publish_jobs from anon;
revoke select on public.meta_connections from anon, authenticated;
revoke select on public.meta_pages from anon, authenticated;
revoke insert, update, delete on public.mission_lead_candidates from authenticated;
revoke select, insert, update, delete on public.mission_lead_candidates from anon;
revoke insert, update, delete on public.payment_merchant_accounts from anon, authenticated;
revoke insert, update, delete on public.phone_provisions from anon, authenticated;
revoke select, insert, update, delete on public.phone_purchases from anon, authenticated;
revoke select, insert, update, delete on public.platform_calls from anon, authenticated;
revoke insert, update, delete on public.portal_profiles from authenticated;
revoke select, insert, update, delete on public.portal_profiles from anon;
revoke update on public.profiles from anon, authenticated;
revoke insert, update, delete on public.quote_acceptance_links from authenticated;
revoke select, insert, update, delete on public.quote_acceptance_links from anon;
revoke insert, update, delete on public.quote_acceptances from authenticated;
revoke select, insert, update, delete on public.quote_acceptances from anon;
revoke insert, update, delete on public.sales_autopilot_settings from authenticated;
revoke select, insert, update, delete on public.sales_autopilot_settings from anon;
revoke insert, update, delete on public.sales_journey_runs from authenticated;
revoke select, insert, update, delete on public.sales_journey_runs from anon;
revoke insert, update, delete on public.sales_journey_steps from authenticated;
revoke select, insert, update, delete on public.sales_journey_steps from anon;
revoke insert, update, delete on public.sales_journeys from authenticated;
revoke select, insert, update, delete on public.sales_journeys from anon;
revoke select, insert, update, delete on public.social_comment_campaigns from anon;
revoke insert, update, delete on public.social_comment_events from authenticated;
revoke select, insert, update, delete on public.social_comment_events from anon;
revoke insert, update, delete on public.social_messages from authenticated;
revoke select, insert, update, delete on public.social_messages from anon;
revoke select, insert, update, delete on public.social_oauth_pending from anon, authenticated;
revoke select, insert, update, delete on public.social_openpost_workspaces from anon, authenticated;
revoke select, insert, update, delete on public.social_provider_credentials from anon, authenticated;
revoke insert, update, delete on public.strategy_experiments from authenticated;
revoke select, insert, update, delete on public.strategy_experiments from anon;
revoke select on public.twilio_accounts from authenticated;
revoke insert, update, delete on public.voice_inbound_numbers from authenticated;
revoke select, insert, update, delete on public.voice_inbound_numbers from anon;
grant select (company_id, connected_at, connected_by, created_at, dinero_organization_id, dinero_organization_name, disconnected_at, id, last_sync_error, last_synced_at, status, updated_at) on public.dinero_connections to authenticated;
grant select (agreement_number, company_id, company_name, connected_at, connected_by, created_at, disconnected_at, id, last_sync_error, last_synced_at, status, updated_at) on public.economic_connections to authenticated;
grant select (company_id, connected_at, created_at, email_address, id, last_synced_at, provider, scopes, status, token_expires_at, updated_at, user_id) on public.email_accounts to authenticated;
grant update (phone) on public.employee_profiles to authenticated;
grant select (id, company_id, status) on public.meta_connections to authenticated;
grant select (company_id, created_at, id, leadgen_subscribed, leadgen_subscribed_at, meta_connection_id, page_id, page_name, updated_at) on public.meta_pages to authenticated;
grant update (avatar_url, full_name, onboarding_completed, onboarding_goal) on public.profiles to authenticated;
grant select (account_sid, account_type, balance, balance_currency, company_id, created_at, friendly_name, id, last_balance_check, status, updated_at) on public.twilio_accounts to authenticated;

-- 2. Writes that could cross tenants
drop policy if exists "Users can insert own profile" on public.profiles;
drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert own profile" on public.profiles
  for insert to authenticated
  with check (user_id = auth.uid() and company_id is null);

alter policy "Company admins can manage non-system roles in their company" on public.user_roles
  using (public.is_company_admin(auth.uid()) and role <> 'system_admin'::public.app_role
         and company_id = public.get_user_company_id(auth.uid())
         and public.get_user_company_id(user_id) = public.get_user_company_id(auth.uid()))
  with check (public.is_company_admin(auth.uid()) and role <> 'system_admin'::public.app_role
         and company_id = public.get_user_company_id(auth.uid())
         and public.get_user_company_id(user_id) = public.get_user_company_id(auth.uid()));

-- An inactive employee record only counts in the user's own company, so another
-- company cannot lock someone out by creating one.
create or replace function public.get_user_company_id(_user_id uuid)
returns uuid language sql stable security definer set search_path to 'public'
as $function$
  select p.company_id
  from public.profiles p
  where p.user_id = _user_id
    and not exists (
      select 1 from public.employee_profiles ep
      where ep.user_id = _user_id and ep.company_id = p.company_id and ep.is_active = false
    )
$function$;

create or replace function public.increment_campaign_replies(p_campaign_id uuid)
returns void language sql security definer set search_path to 'public'
as $function$
  update public.bulk_email_campaigns
  set total_replied = total_replied + 1
  where id = p_campaign_id
    and (auth.role() = 'service_role' or company_id = public.get_user_company_id(auth.uid()));
$function$;

-- 3. Functions only the server (or another definer function) may call
do $$
declare f regprocedure;
begin
  for f in
    select p.oid from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('bootstrap_company_profile', 'bootstrap_company_admin', 'get_active_webhooks_for_event',
        'cleanup_old_sessions', 'company_has_access', 'increment_campaign_opens', 'increment_campaign_unsubs',
        'log_activity', 'update_webhook_counters', 'resolve_mcp_token', 'strategy_arm_stats')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- 4. Without login only the deliberately public functions and the policy helpers
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           has_function_privilege('authenticated', p.oid, 'execute') as authed,
           has_function_privilege('service_role', p.oid, 'execute') as service
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('get_invitation_by_token', 'get_company_by_activation_code', 'validate_activation_code', 'portal_listings', 'get_published_seo_pages', 'growth_seo_published_articles', 'growth_seo_ingest_article', 'get_user_company_id', 'has_role', 'is_company_admin', 'is_readonly')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    -- Keep what signed-in users and the server have today, even if it came via PUBLIC.
    if f.authed then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.service then execute format('grant execute on function %s to service_role', f.sig); end if;
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end $$;

-- 5. Fail the whole migration if anything is still open
do $$
begin
  if has_column_privilege('authenticated', 'public.profiles', 'company_id', 'update')
     or has_column_privilege('authenticated', 'public.employee_profiles', 'company_id', 'update') then
    raise exception 'a user can still move between companies';
  end if;
  if has_column_privilege('authenticated', 'public.email_accounts', 'refresh_token', 'select')
     or has_column_privilege('authenticated', 'public.twilio_accounts', 'auth_token', 'select')
     or has_column_privilege('authenticated', 'public.dinero_connections', 'refresh_token', 'select')
     or has_column_privilege('authenticated', 'public.economic_connections', 'agreement_grant_token', 'select')
     or has_column_privilege('authenticated', 'public.meta_connections', 'access_token_ciphertext', 'select')
     or has_column_privilege('authenticated', 'public.meta_pages', 'page_access_token_ciphertext', 'select') then
    raise exception 'integration secrets are still readable';
  end if;
  if has_function_privilege('authenticated', 'public.bootstrap_company_profile(uuid,text)', 'execute') then
    raise exception 'a user can still join any company';
  end if;
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('get_invitation_by_token', 'get_company_by_activation_code', 'validate_activation_code', 'portal_listings', 'get_published_seo_pages', 'growth_seo_published_articles', 'growth_seo_ingest_article', 'get_user_company_id', 'has_role', 'is_company_admin', 'is_readonly')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  ) then
    raise exception 'functions are still callable without login';
  end if;
end $$;
