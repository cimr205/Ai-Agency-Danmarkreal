-- ARCH-4: three places matched an e-mail to a customer in three ways. With two
-- records on one address the row kept customer_id null while the journey woke
-- anyway, so the closer answered an older message; mail a person sent from the
-- app was stored under contact_id only and was invisible to the closer.
-- Now emails.customer_id is set once, before the row is stored, and every
-- later step reads it. route_incoming_email keeps its stricter rule for the
-- CRM link (contact_id): with duplicates it stays 'ambiguous' for a person.
--
-- Tenant boundary: these triggers run as definer and trust the row's
-- company_id, so a user may only write mail into the own workspace and mailbox,
-- and nobody may point a row at another workspace's mailbox or CRM records.
--
-- Rollback: restore the insert/update policies on emails (20260812000008,
-- 20260818000005); drop trigger aa_email_customer and functions
-- trg_email_assign_customer, resolve_email_customer,
-- trg_journey_human_reply (and its trigger zzz_journey_human_reply); restore
-- trg_resolve_inbound_email from 20260913080825.

-- The one rule: among records with this address, the one we are selling to.
create or replace function public.resolve_email_customer(_company_id uuid, _email text)
returns uuid
language sql stable security definer set search_path = public as $$
  select c.id
    from public.customers c
    left join public.sales_journeys j on j.company_id = c.company_id and j.customer_id = c.id
   where c.company_id = _company_id and c.normalized_email = nullif(lower(trim(_email)), '')
   order by j.last_outbound_at desc nulls last, (j.id is not null) desc, (c.record_type = 'customer') desc, c.created_at desc, c.id
   limit 1;
$$;
revoke all on function public.resolve_email_customer(uuid,text) from public, anon, authenticated;
grant execute on function public.resolve_email_customer(uuid,text) to service_role;

create or replace function public.trg_email_assign_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_count integer; v_ins boolean := tg_op = 'INSERT';
  v_moved boolean := tg_op = 'UPDATE' and new.company_id is distinct from old.company_id;
begin
  -- Only what is new or changed is checked, so clean-up by a foreign key never fails here.
  if v_ins or v_moved or new.email_account_id is distinct from old.email_account_id then
    if not exists (select 1 from public.email_accounts where id = new.email_account_id and company_id = new.company_id) then
      raise exception 'Mailbox does not belong to the workspace' using errcode = '42501';
    end if;
  end if;
  if new.customer_id is not null and (v_ins or v_moved or new.customer_id is distinct from old.customer_id)
     and not exists (select 1 from public.customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Customer does not belong to the workspace' using errcode = '42501';
  end if;
  if new.contact_id is not null and (v_ins or v_moved or new.contact_id is distinct from old.contact_id)
     and not exists (select 1 from public.customers where id = new.contact_id and company_id = new.company_id) then
    raise exception 'Contact does not belong to the workspace' using errcode = '42501';
  end if;
  if new.deal_id is not null and (v_ins or v_moved or new.deal_id is distinct from old.deal_id)
     and not exists (select 1 from public.deals where id = new.deal_id and company_id = new.company_id) then
    raise exception 'Deal does not belong to the workspace' using errcode = '42501';
  end if;
  if not v_ins then return new; end if;

  if new.customer_id is null then new.customer_id := new.contact_id; end if;
  if new.customer_id is null and new.thread_id is not null then
    select count(distinct e.customer_id), (array_agg(e.customer_id))[1] into v_count, v_customer
      from public.emails e
     where e.company_id = new.company_id and e.email_account_id = new.email_account_id
       and e.thread_id = new.thread_id and e.customer_id is not null;
    if v_count = 1 then new.customer_id := v_customer; end if;
  end if;
  if new.customer_id is null then
    new.customer_id := public.resolve_email_customer(new.company_id,
      case when new.direction = 'outbound'
           then coalesce(substring(new.to_addresses ->> 0 from '<([^<>]+)>'), new.to_addresses ->> 0)
           else new.from_address end);
  end if;
  return new;
end; $$;
revoke all on function public.trg_email_assign_customer() from public, anon, authenticated;
drop trigger if exists aa_email_customer on public.emails;
create trigger aa_email_customer
  before insert or update of company_id, email_account_id, customer_id, contact_id, deal_id on public.emails
  for each row execute function public.trg_email_assign_customer();

-- Users write their own mail, in their own workspace, through their own mailbox.
-- The service role (sync, send, engine) bypasses RLS.
drop policy if exists "Users can insert own emails" on public.emails;
create policy "Users can insert own emails" on public.emails for insert to authenticated
  with check (user_id = auth.uid() and company_id = public.get_user_company_id(auth.uid())
    and exists (select 1 from public.email_accounts a
                 where a.id = emails.email_account_id and a.user_id = auth.uid() and a.company_id = emails.company_id));
drop policy if exists "Users can update own emails" on public.emails;
create policy "Users can update own emails" on public.emails for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and company_id = public.get_user_company_id(auth.uid())
    and exists (select 1 from public.email_accounts a
                 where a.id = emails.email_account_id and a.user_id = auth.uid() and a.company_id = emails.company_id));

create or replace function public.trg_resolve_inbound_email()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_customer_id uuid := NEW.customer_id;
  v_deal_id uuid;
  v_deal_count integer;
  v_had_pending_followup boolean := false;
  v_is_reply boolean := false;
  v_event_type text := 'email.received';
begin
  if NEW.direction <> 'inbound' then
    return NEW;
  end if;

  begin
    if NEW.thread_id is not null then
      select exists (
        select 1 from public.emails e
        where e.email_account_id = NEW.email_account_id
          and e.thread_id = NEW.thread_id
          and e.direction = 'outbound'
          and e.id <> NEW.id
      ) into v_is_reply;
    end if;

    if v_customer_id is not null then
      select (c.next_followup_at is not null) into v_had_pending_followup
      from public.customers c where c.id = v_customer_id;

      if v_is_reply then
        update public.customers
        set next_followup_at = null, last_touched_at = now()
        where id = v_customer_id;
      else
        update public.customers set last_touched_at = now() where id = v_customer_id;
      end if;

      select count(*) into v_deal_count
      from public.deals d
      where d.customer_id = v_customer_id and d.stage not in ('won', 'lost');

      if v_deal_count = 1 then
        select d.id into v_deal_id
        from public.deals d
        where d.customer_id = v_customer_id and d.stage not in ('won', 'lost');
      end if;
    end if;

    if NEW.from_address is not null then
      update public.bulk_email_recipients
      set replied_at = now()
      where company_id = NEW.company_id
        and lower(trim(email)) = lower(trim(NEW.from_address))
        and replied_at is null;
      if found then
        v_is_reply := true;
      end if;
    end if;

    v_event_type := case when v_is_reply then 'email.replied' else 'email.received' end;

    update public.emails
    set deal_id = coalesce(deal_id, v_deal_id)
    where id = NEW.id;

    perform emit_workspace_event(
      NEW.company_id, v_event_type, 'email', 'email', NEW.id::text,
      jsonb_build_object(
        'from_address', NEW.from_address, 'subject', NEW.subject,
        'customer_id', v_customer_id, 'deal_id', v_deal_id,
        'had_pending_followup', v_had_pending_followup,
        'thread_continuity', v_is_reply
      ),
      NEW.user_id
    );
  exception when others then null;
  end;

  return NEW;
end;
$$;

-- A person answered the customer themselves: the closer does not answer the
-- same message afterwards. The engine's own mails carry a journey Message-ID.
create or replace function public.trg_journey_human_reply() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'outbound' and new.customer_id is not null and coalesce(new.message_id_header, '') not like '<journey-%' then
    update public.sales_journeys j set next_action = null, updated_at = now()
     where j.company_id = new.company_id and j.customer_id = new.customer_id and j.next_action = 'closer.reply'
       -- An old sent mail imported by a sync is not an answer to a newer message.
       and not exists (select 1 from public.emails i where i.company_id = new.company_id and i.customer_id = new.customer_id
                        and i.direction = 'inbound' and i.received_at > new.received_at)
       and (j.last_inbound_at is null or new.received_at >= j.last_inbound_at - interval '10 minutes');
  end if;
  return new;
end; $$;
drop trigger if exists zzz_journey_human_reply on public.emails;
create trigger zzz_journey_human_reply after insert on public.emails
  for each row execute function public.trg_journey_human_reply();
