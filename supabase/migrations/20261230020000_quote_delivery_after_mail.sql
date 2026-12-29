-- ARCH-1: ai_send_quote marks a quote sent before its mail goes out (the
-- acceptance link must exist to be in the mail). The quote trigger then moved
-- the journey to quote_sent and replanned it, so a failed send was recorded as
-- superseded and the customer got a follow-up for a mail that never arrived.
--
-- Now neither the quote nor the journey moves before delivery:
--  * ai_prepare_quote_delivery issues the link and leaves a draft a draft;
--  * journey_finish_action records the delivery in the same transaction as it
--    completes the send, so a worker dying in between cannot lose the follow-up;
--  * a customer opening the link proves delivery too (the token is only in the mail).
-- ai_send_quote keeps its name and result for workers that are still running the
-- previous code: it marks the quote sent at once, and the journey still waits for
-- journey_finish_action. A quote marked sent any other way moves it as before.
--
-- Rollback: redeploy the previous journey-tick, then re-run the definitions of
-- ai_send_quote (20261223110000), trg_journey_on_quote and journey_finish_action
-- (20261223100000); drop the two token wrappers and rename *_checked back; drop
-- ai_prepare_quote_delivery, journey_deliver_quote, journey_apply_quote_sent and
-- quote_acceptance_links.pending_delivery.

alter table public.quote_acceptance_links add column if not exists pending_delivery boolean not null default false;

create or replace function public.journey_apply_quote_sent(_journey_id uuid, _quote_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.journey_apply(_journey_id, 'quote_sent', 'quote.sent', 'ai', jsonb_build_object('ref', 'quote:' || _quote_id)) is null then
    update public.sales_journeys set next_action = 'closer.quote_follow_up', next_action_at = now() + interval '3 days', updated_at = now()
     where id = _journey_id and stage = 'negotiating';
  end if;
end; $$;
revoke all on function public.journey_apply_quote_sent(uuid,uuid) from public, anon, authenticated, service_role;

create or replace function public.trg_journey_on_quote() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_customer uuid := coalesce(new.customer_id, new.lead_id); v_id uuid;
begin
  if v_customer is null then return new; end if;
  select id into v_id from public.sales_journeys where company_id = new.company_id and customer_id = v_customer;
  if v_id is null then return new; end if;
  if tg_op = 'INSERT' then
    update public.sales_journeys set quote_id = new.id, updated_at = now() where id = v_id;
    if public.journey_apply(v_id, 'quote_draft', 'quote.created', 'ai', jsonb_build_object('ref', 'quote:' || new.id)) is null then
      -- A revised quote during negotiation: it still has to be sent.
      update public.sales_journeys set next_action = 'quote.send', next_action_at = now(), updated_at = now()
       where id = v_id and stage in ('negotiating', 'rejected', 'expired');
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'sent' then
      if coalesce(current_setting('journey.quote_mail_pending', true), '') <> new.id::text then
        perform public.journey_apply_quote_sent(v_id, new.id);
      end if;
    elsif new.status in ('rejected', 'expired') then
      perform public.journey_apply(v_id, new.status, 'quote.' || new.status, 'customer', jsonb_build_object('ref', 'quote:' || new.id));
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.trg_journey_on_quote() from public, anon, authenticated;

create or replace function public.ai_send_quote(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_q.status = 'sent' then
    return jsonb_build_object('sent', true, 'replay', true, 'quote_id', v_q.id);
  end if;
  if v_q.status <> 'draft' then raise exception 'Only a draft quote can be sent' using errcode = '55000'; end if;
  if v_q.valid_until is not null and v_q.valid_until < current_date then raise exception 'The quote has expired' using errcode = '55000'; end if;
  -- Transaction-local: the journey waits for journey_quote_delivered.
  perform set_config('journey.quote_mail_pending', v_q.id::text, true);
  update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()), version = version + 1, updated_at = now()
   where id = v_q.id returning * into v_q;
  perform set_config('journey.quote_mail_pending', '', true);
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  return jsonb_build_object('sent', true, 'quote_id', v_q.id, 'total', v_q.total, 'link_id', v_link.id, 'expires_at', v_link.expires_at);
end; $$;
revoke all on function public.ai_send_quote(uuid,uuid,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_send_quote(uuid,uuid,text,uuid,integer) to service_role;

create or replace function public.ai_prepare_quote_delivery(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_q.status <> 'draft' then raise exception 'Only a draft quote can be prepared' using errcode = '55000'; end if;
  if v_q.valid_until is not null and v_q.valid_until < current_date then raise exception 'The quote has expired' using errcode = '55000'; end if;
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  update public.quote_acceptance_links set pending_delivery = true where id = v_link.id;
  return jsonb_build_object('quote_id', v_q.id, 'total', v_q.total, 'link_id', v_link.id, 'expires_at', v_link.expires_at);
end; $$;
revoke all on function public.ai_prepare_quote_delivery(uuid,uuid,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_prepare_quote_delivery(uuid,uuid,text,uuid,integer) to service_role;

-- The mail is out: a prepared draft becomes sent (if it still is what was
-- mailed) and the journey starts following it up. Safe to call again.
create or replace function public.journey_deliver_quote(_company_id uuid, _quote_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links; v_id uuid;
begin
  -- Lock order as in accept_quote_by_token: link, then quote.
  select * into v_link from public.quote_acceptance_links
   where quote_id = _quote_id and company_id = _company_id and pending_delivery and revoked_at is null and used_at is null
   order by created_at desc limit 1 for update;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then return; end if;
  if v_q.status = 'draft' and v_link.id is not null
     and v_q.version = v_link.quote_version and public.quote_content_hash(v_q) = v_link.content_hash then
    perform set_config('journey.quote_mail_pending', v_q.id::text, true);
    update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()), version = version + 1, updated_at = now()
     where id = v_q.id returning * into v_q;
    perform set_config('journey.quote_mail_pending', '', true);
    update public.quote_acceptance_links set quote_version = v_q.version, pending_delivery = false where id = v_link.id;
  end if;
  -- Still a draft (changed meanwhile), or accepted or rejected: nothing to follow up.
  if v_q.status <> 'sent' then return; end if;
  select id into v_id from public.sales_journeys where company_id = _company_id and customer_id = coalesce(v_q.customer_id, v_q.lead_id);
  if v_id is not null then perform public.journey_apply_quote_sent(v_id, v_q.id); end if;
end; $$;
revoke all on function public.journey_deliver_quote(uuid,uuid) from public, anon, authenticated, service_role;

create or replace function public.journey_finish_action(_action_id uuid, _ok boolean, _result jsonb, _error text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_a public.autopilot_actions;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.autopilot_actions set
    status = case when _ok then 'completed' else 'failed' end,
    executed_at = case when _ok then now() else executed_at end,
    result = _result, failure_reason = _error, updated_at = now(),
    verification = jsonb_build_object('verified', _ok, 'by', 'journey-conductor', 'at', now())
  where id = _action_id and status = 'executing'
  returning * into v_a;
  if _ok and v_a.action_type in ('email.send', 'social.message') and v_a.execution_payload ->> 'key' like 'quote.send.%' then
    perform public.journey_deliver_quote(v_a.company_id, (v_a.execution_payload ->> 'quote_id')::uuid);
  end if;
end; $$;
revoke all on function public.journey_finish_action(uuid,boolean,jsonb,text) from public, anon, authenticated;
grant execute on function public.journey_finish_action(uuid,boolean,jsonb,text) to service_role;

-- The token exists only in the mail, so a customer using it has received the mail
-- even when the worker has not recorded that yet. The existing readers are wrapped
-- rather than copied, so their definitions stay in one place.
create or replace function public.quote_confirm_delivery_by_token(_token_hash text) returns void
language plpgsql security definer set search_path = public as $$
declare v_link public.quote_acceptance_links;
begin
  select * into v_link from public.quote_acceptance_links
   where token_hash = lower(_token_hash) and pending_delivery and revoked_at is null and used_at is null and expires_at >= now();
  if found then perform public.journey_deliver_quote(v_link.company_id, v_link.quote_id); end if;
end; $$;
revoke all on function public.quote_confirm_delivery_by_token(text) from public, anon, authenticated, service_role;

alter function public.get_quote_by_token(text) rename to get_quote_by_token_checked;
revoke all on function public.get_quote_by_token_checked(text) from public, anon, authenticated, service_role;
create function public.get_quote_by_token(_token_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  perform public.quote_confirm_delivery_by_token(_token_hash);
  return public.get_quote_by_token_checked(_token_hash);
end; $$;
revoke all on function public.get_quote_by_token(text) from public, anon, authenticated;
grant execute on function public.get_quote_by_token(text) to service_role;

alter function public.accept_quote_by_token(text,text,text,text) rename to accept_quote_by_token_checked;
revoke all on function public.accept_quote_by_token_checked(text,text,text,text) from public, anon, authenticated, service_role;
create function public.accept_quote_by_token(_token_hash text, _name text, _ip_hash text, _user_agent text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  perform public.quote_confirm_delivery_by_token(_token_hash);
  return public.accept_quote_by_token_checked(_token_hash, _name, _ip_hash, _user_agent);
end; $$;
revoke all on function public.accept_quote_by_token(text,text,text,text) from public, anon, authenticated;
grant execute on function public.accept_quote_by_token(text,text,text,text) to service_role;
