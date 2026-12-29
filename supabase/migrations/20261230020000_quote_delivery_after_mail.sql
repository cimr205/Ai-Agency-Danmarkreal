-- ARCH-1: ai_send_quote marks a quote sent before its mail goes out (the
-- acceptance link must exist to be in the mail). The quote trigger then moved
-- the journey to quote_sent and replanned it, so a failed send was recorded as
-- superseded and the customer got a follow-up for a mail that never arrived.
--
-- Now ai_send_quote leaves the journey where it is, and the sales engine calls
-- journey_quote_delivered once the provider accepted the mail. A quote marked
-- sent any other way moves the journey as before.
--
-- Rollback: redeploy the previous journey-tick, then re-run the definitions of
-- ai_send_quote (20261223110000) and trg_journey_on_quote (20261223100000) and
-- drop journey_quote_delivered and journey_apply_quote_sent.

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

create or replace function public.journey_quote_delivered(_company_id uuid, _quote_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  -- Accepted or rejected meanwhile: the journey has already moved further.
  if v_q.status <> 'sent' then return; end if;
  select id into v_id from public.sales_journeys where company_id = _company_id and customer_id = coalesce(v_q.customer_id, v_q.lead_id);
  if v_id is not null then perform public.journey_apply_quote_sent(v_id, v_q.id); end if;
end; $$;
revoke all on function public.journey_quote_delivered(uuid,uuid) from public, anon, authenticated;
grant execute on function public.journey_quote_delivered(uuid,uuid) to service_role;
