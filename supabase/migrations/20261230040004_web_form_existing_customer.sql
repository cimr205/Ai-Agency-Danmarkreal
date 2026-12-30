-- ARCH-5: a form from someone already in the CRM created a task for the team,
-- while the sales engine carried on with its own follow-ups as if nothing had
-- been said. The person has now written: pending AI nudges stop. The engine
-- does not read form messages, so the reply stays with the team's task.
--
-- Rollback: drop trigger journey_on_web_form and function trg_journey_on_web_form.

create or replace function public.trg_journey_on_web_form() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'accepted' and new.customer_id is not null then
    update public.sales_journeys set next_action = null, last_inbound_at = now(), updated_at = now()
     where company_id = new.company_id
       -- The same person can have more than one record with the address.
       and customer_id in (select c.id from public.customers c, public.customers me
                            where me.id = new.customer_id and me.company_id = new.company_id and c.company_id = new.company_id
                              and (c.id = me.id or c.normalized_email = me.normalized_email))
       and next_action in ('outreach.plan', 'outreach.send', 'outreach.follow_up', 'closer.quote_follow_up')
       -- A journey this very submission just opened has nothing stale to stop.
       and created_at < new.received_at - interval '1 minute';
  end if;
  return new;
end; $$;
drop trigger if exists journey_on_web_form on public.inbound_submissions;
create trigger journey_on_web_form after insert on public.inbound_submissions
  for each row execute function public.trg_journey_on_web_form();
