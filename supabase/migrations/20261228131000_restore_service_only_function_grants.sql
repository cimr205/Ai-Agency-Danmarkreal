-- Production had drifted: these functions were executable by roles that earlier
-- migrations intend to exclude. Restores that intent; only narrows access.

revoke all on function public.attach_invoice_checkout_session(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.attach_invoice_checkout_session(uuid,uuid,text) to service_role;
revoke all on function public.booking_caller_ok(uuid) from public, anon, authenticated;
grant execute on function public.booking_caller_ok(uuid) to service_role;
revoke all on function public.claim_workflow_runs(text,integer) from public, anon, authenticated;
grant execute on function public.claim_workflow_runs(text,integer) to service_role;
revoke all on function public.claim_workflow_steps(text,integer,integer) from public, anon, authenticated;
grant execute on function public.claim_workflow_steps(text,integer,integer) to service_role;
revoke all on function public.consume_invoice_payment_reference(uuid,uuid) from public, anon, authenticated;
grant execute on function public.consume_invoice_payment_reference(uuid,uuid) to service_role;
revoke all on function public.emit_workspace_event(uuid,text,text,text,text,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.emit_workspace_event(uuid,text,text,text,text,jsonb,uuid) to service_role;
revoke all on function public.emit_workspace_event(uuid,text,text,text,text,jsonb,uuid,text,text,uuid,uuid,integer,timestamp with time zone) from public, anon, authenticated;
grant execute on function public.emit_workspace_event(uuid,text,text,text,text,jsonb,uuid,text,text,uuid,uuid,integer,timestamp with time zone) to service_role;
revoke all on function public.finish_workflow_step(uuid,text,boolean,jsonb,text,text,boolean) from public, anon, authenticated;
grant execute on function public.finish_workflow_step(uuid,text,boolean,jsonb,text,text,boolean) to service_role;
revoke all on function public.growth_checkpoint(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.growth_checkpoint(uuid,text,jsonb) to service_role;
revoke all on function public.growth_claim_task(text,integer,uuid) from public, anon, authenticated;
grant execute on function public.growth_claim_task(text,integer,uuid) to service_role;
revoke all on function public.growth_consume_approval(uuid,text,text) from public, anon, authenticated;
grant execute on function public.growth_consume_approval(uuid,text,text) to service_role;
revoke all on function public.growth_finish_task(uuid,text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.growth_finish_task(uuid,text,text,jsonb,text) to service_role;
revoke all on function public.growth_reserve_budget(uuid,numeric) from public, anon, authenticated;
grant execute on function public.growth_reserve_budget(uuid,numeric) to service_role;
revoke all on function public.growth_settle_budget(uuid,numeric,numeric) from public, anon, authenticated;
grant execute on function public.growth_settle_budget(uuid,numeric,numeric) to service_role;
revoke all on function public.ingest_meta_lead(text,text,text,text,text,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.ingest_meta_lead(text,text,text,text,text,text,text,text,text,jsonb) to service_role;
revoke all on function public.ingest_meta_lead(uuid,uuid,text,text,text,text,text,text,text,text,timestamp with time zone,jsonb) from public, anon, authenticated;
grant execute on function public.ingest_meta_lead(uuid,uuid,text,text,text,text,text,text,text,text,timestamp with time zone,jsonb) to service_role;
revoke all on function public.link_business_entities(uuid,text,uuid,text,text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.link_business_entities(uuid,text,uuid,text,text,uuid,uuid,jsonb) to service_role;
revoke all on function public.mark_workflow_step_attention(uuid,text,text) from public, anon, authenticated;
grant execute on function public.mark_workflow_step_attention(uuid,text,text) to service_role;
revoke all on function public.register_invoice_payment_service(uuid,uuid,numeric,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.register_invoice_payment_service(uuid,uuid,numeric,text,text,text,jsonb) to service_role;
revoke all on function public.register_invoice_payment_service(uuid,uuid,numeric,text,timestamp with time zone,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.register_invoice_payment_service(uuid,uuid,numeric,text,timestamp with time zone,text,text,jsonb) to service_role;
revoke all on function public.reserve_workflow_side_effect(uuid,text,text) from public, anon, authenticated;
grant execute on function public.reserve_workflow_side_effect(uuid,text,text) to service_role;
revoke all on function public.resolve_external_identity(uuid,uuid,text,text,text,text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.resolve_external_identity(uuid,uuid,text,text,text,text,text,uuid,jsonb) to service_role;
revoke all on function public.resolve_invoice_payment_reference(text,text) from public, anon, authenticated;
grant execute on function public.resolve_invoice_payment_reference(text,text) to service_role;
revoke all on function public.route_incoming_email(uuid,uuid) from public, anon, authenticated;
grant execute on function public.route_incoming_email(uuid,uuid) to service_role;
revoke all on function public.seo_autopilot_cron_secret_matches(text) from public, anon, authenticated;
grant execute on function public.seo_autopilot_cron_secret_matches(text) to service_role;
revoke all on function public.transition_deal_stage_service(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.transition_deal_stage_service(uuid,uuid,text,uuid) to service_role;

revoke all on function public.admin_update_employee(uuid,text,text,text,text,boolean) from public, anon;
grant execute on function public.admin_update_employee(uuid,text,text,text,text,boolean) to authenticated, service_role;
revoke all on function public.can_approve_tenant_offers(uuid) from public, anon;
grant execute on function public.can_approve_tenant_offers(uuid) to authenticated, service_role;
revoke all on function public.can_grant_shift_permissions(uuid) from public, anon;
grant execute on function public.can_grant_shift_permissions(uuid) to authenticated, service_role;
revoke all on function public.can_manage_shifts(uuid) from public, anon;
grant execute on function public.can_manage_shifts(uuid) to authenticated, service_role;
revoke all on function public.create_invoice_payment_reference(uuid,text,timestamp with time zone) from public, anon;
grant execute on function public.create_invoice_payment_reference(uuid,text,timestamp with time zone) to authenticated, service_role;
revoke all on function public.growth_business_impact(date,date) from public, anon;
grant execute on function public.growth_business_impact(date,date) to authenticated, service_role;
revoke all on function public.growth_can_approve(uuid) from public, anon;
grant execute on function public.growth_can_approve(uuid) to authenticated, service_role;
revoke all on function public.growth_can_operate(uuid) from public, anon;
grant execute on function public.growth_can_operate(uuid) to authenticated, service_role;
revoke all on function public.growth_decide_approval(uuid,boolean,text) from public, anon;
grant execute on function public.growth_decide_approval(uuid,boolean,text) to authenticated, service_role;
revoke all on function public.growth_decide_recommendation(uuid,boolean,text) from public, anon;
grant execute on function public.growth_decide_recommendation(uuid,boolean,text) to authenticated, service_role;
revoke all on function public.growth_enqueue_task(text,text,jsonb,text,text,smallint,numeric) from public, anon;
grant execute on function public.growth_enqueue_task(text,text,jsonb,text,text,smallint,numeric) to authenticated, service_role;
revoke all on function public.growth_is_system_admin(uuid) from public, anon;
grant execute on function public.growth_is_system_admin(uuid) to authenticated, service_role;
revoke all on function public.growth_mark_recommendation_implemented(uuid,date) from public, anon;
grant execute on function public.growth_mark_recommendation_implemented(uuid,date) to authenticated, service_role;
revoke all on function public.growth_request_analytics_connection(text,text) from public, anon;
grant execute on function public.growth_request_analytics_connection(text,text) to authenticated, service_role;
revoke all on function public.growth_seo_configure_site(text,boolean,smallint,smallint,text) from public, anon;
grant execute on function public.growth_seo_configure_site(text,boolean,smallint,smallint,text) to authenticated, service_role;
revoke all on function public.growth_seo_decide_draft(uuid,boolean,text) from public, anon;
grant execute on function public.growth_seo_decide_draft(uuid,boolean,text) to authenticated, service_role;
revoke all on function public.growth_seo_set_auto_publish(boolean,smallint,smallint) from public, anon;
grant execute on function public.growth_seo_set_auto_publish(boolean,smallint,smallint) to authenticated, service_role;
revoke all on function public.growth_seo_unpublish(uuid,text) from public, anon;
grant execute on function public.growth_seo_unpublish(uuid,text) to authenticated, service_role;
revoke all on function public.growth_set_analytics_connection_status(uuid,text) from public, anon;
grant execute on function public.growth_set_analytics_connection_status(uuid,text) to authenticated, service_role;
revoke all on function public.growth_set_budget(numeric,numeric) from public, anon;
grant execute on function public.growth_set_budget(numeric,numeric) to authenticated, service_role;
revoke all on function public.update_deal_stage(uuid,text) from public, anon;
grant execute on function public.update_deal_stage(uuid,text) to authenticated, service_role;
revoke all on function public.update_lead_status(uuid,lead_status) from public, anon;
grant execute on function public.update_lead_status(uuid,lead_status) to authenticated, service_role;
revoke all on function public.update_task_status(uuid,task_status) from public, anon;
grant execute on function public.update_task_status(uuid,task_status) to authenticated, service_role;

alter default privileges for role postgres in schema public revoke all on routines from anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.attach_invoice_checkout_session(uuid,uuid,text)',
    'public.booking_caller_ok(uuid)',
    'public.claim_workflow_runs(text,integer)',
    'public.claim_workflow_steps(text,integer,integer)',
    'public.consume_invoice_payment_reference(uuid,uuid)',
    'public.emit_workspace_event(uuid,text,text,text,text,jsonb,uuid)',
    'public.emit_workspace_event(uuid,text,text,text,text,jsonb,uuid,text,text,uuid,uuid,integer,timestamp with time zone)',
    'public.finish_workflow_step(uuid,text,boolean,jsonb,text,text,boolean)',
    'public.growth_checkpoint(uuid,text,jsonb)',
    'public.growth_claim_task(text,integer,uuid)',
    'public.growth_consume_approval(uuid,text,text)',
    'public.growth_finish_task(uuid,text,text,jsonb,text)',
    'public.growth_reserve_budget(uuid,numeric)',
    'public.growth_settle_budget(uuid,numeric,numeric)',
    'public.ingest_meta_lead(text,text,text,text,text,text,text,text,text,jsonb)',
    'public.ingest_meta_lead(uuid,uuid,text,text,text,text,text,text,text,text,timestamp with time zone,jsonb)',
    'public.link_business_entities(uuid,text,uuid,text,text,uuid,uuid,jsonb)',
    'public.mark_workflow_step_attention(uuid,text,text)',
    'public.register_invoice_payment_service(uuid,uuid,numeric,text,text,text,jsonb)',
    'public.register_invoice_payment_service(uuid,uuid,numeric,text,timestamp with time zone,text,text,jsonb)',
    'public.reserve_workflow_side_effect(uuid,text,text)',
    'public.resolve_external_identity(uuid,uuid,text,text,text,text,text,uuid,jsonb)',
    'public.resolve_invoice_payment_reference(text,text)',
    'public.route_incoming_email(uuid,uuid)',
    'public.seo_autopilot_cron_secret_matches(text)',
    'public.transition_deal_stage_service(uuid,uuid,text,uuid)'
  ] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
       or not has_function_privilege('service_role', f, 'execute') then
      raise exception 'unexpected privileges on %', f;
    end if;
  end loop;
  foreach f in array array[
    'public.admin_update_employee(uuid,text,text,text,text,boolean)',
    'public.can_approve_tenant_offers(uuid)',
    'public.can_grant_shift_permissions(uuid)',
    'public.can_manage_shifts(uuid)',
    'public.create_invoice_payment_reference(uuid,text,timestamp with time zone)',
    'public.growth_business_impact(date,date)',
    'public.growth_can_approve(uuid)',
    'public.growth_can_operate(uuid)',
    'public.growth_decide_approval(uuid,boolean,text)',
    'public.growth_decide_recommendation(uuid,boolean,text)',
    'public.growth_enqueue_task(text,text,jsonb,text,text,smallint,numeric)',
    'public.growth_is_system_admin(uuid)',
    'public.growth_mark_recommendation_implemented(uuid,date)',
    'public.growth_request_analytics_connection(text,text)',
    'public.growth_seo_configure_site(text,boolean,smallint,smallint,text)',
    'public.growth_seo_decide_draft(uuid,boolean,text)',
    'public.growth_seo_set_auto_publish(boolean,smallint,smallint)',
    'public.growth_seo_unpublish(uuid,text)',
    'public.growth_set_analytics_connection_status(uuid,text)',
    'public.growth_set_budget(numeric,numeric)',
    'public.update_deal_stage(uuid,text)',
    'public.update_lead_status(uuid,lead_status)',
    'public.update_task_status(uuid,task_status)'
  ] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute')
       or not has_function_privilege('service_role', f, 'execute') then
      raise exception 'unexpected privileges on %', f;
    end if;
  end loop;
end $$;
