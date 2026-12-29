-- At most 10 connected social accounts per company. needs_reauth counts: the
-- connection still exists. Enforced here so no write path can get around it.
-- AFTER trigger: an upsert that only updates an existing row never counts it twice.
create or replace function public.social_enforce_account_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'disconnected' then return null; end if;
  if tg_op = 'UPDATE' and old.status <> 'disconnected' and old.company_id = new.company_id then return null; end if;
  -- Serialises concurrent connects for one company, so two cannot both take the last slot.
  perform pg_advisory_xact_lock(hashtextextended('social_account_limit:' || new.company_id::text, 0));
  if (select count(*) from public.social_accounts where company_id = new.company_id and status <> 'disconnected') > 10 then
    raise exception 'social_account_limit: at most 10 connected accounts per company' using errcode = 'P0A10';
  end if;
  return null;
end $$;

drop trigger if exists social_accounts_limit on public.social_accounts;
create trigger social_accounts_limit after insert or update of status, company_id on public.social_accounts
  for each row execute function public.social_enforce_account_limit();
