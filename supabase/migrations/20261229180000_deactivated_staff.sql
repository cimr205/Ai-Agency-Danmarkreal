-- A deactivated employee keeps a valid login. Company-scoped RLS already refuses
-- them, but own-row policies, definer RPCs, API tokens, paired phones and their
-- connected mailbox did not.
--
-- Rollback: alter role authenticator reset pgrst.db_pre_request; notify pgrst,
-- 'reload config'; drop the triggers and the functions.

-- Inactive in the company the user belongs to; a record elsewhere does not count.
create or replace function public.user_is_deactivated(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    join public.employee_profiles e on e.user_id = p.user_id and e.company_id = p.company_id
    where p.user_id = _user_id and e.is_active = false
  )
$$;
revoke all on function public.user_is_deactivated(uuid) from public, anon, authenticated;
grant execute on function public.user_is_deactivated(uuid) to service_role;

create or replace function public.current_user_is_deactivated()
returns boolean language sql stable security definer set search_path = public as $$
  select public.user_is_deactivated(auth.uid())
$$;
revoke all on function public.current_user_is_deactivated() from public, anon;
grant execute on function public.current_user_is_deactivated() to authenticated, service_role;

-- Runs before every REST and RPC request. Invoker, and anonymous requests never
-- reach the lookup.
create or replace function public.reject_deactivated_user()
returns void language plpgsql security invoker set search_path = public as $$
begin
  if auth.role() = 'authenticated' then
    if public.current_user_is_deactivated() then
      raise exception 'Account deactivated' using errcode = '42501';
    end if;
  end if;
end $$;
grant execute on function public.reject_deactivated_user() to anon, authenticated, service_role;

-- Credentials that work without the user's login end with the employment.
-- Reactivation means connecting the mailbox, phone or AI client again.
create or replace function public.revoke_deactivated_credentials()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Same lock as when a credential is issued, so neither can miss the other.
  perform pg_advisory_xact_lock(hashtextextended('employment:' || new.user_id::text, 0));
  if not public.user_is_deactivated(new.user_id) then return null; end if;
  update public.mcp_tokens set revoked_at = now()
   where user_id = new.user_id and company_id = new.company_id and revoked_at is null;
  update public.phone_devices set status = 'revoked', revoked_at = now()
   where user_id = new.user_id and company_id = new.company_id and revoked_at is null;
  update public.phone_pairing_sessions set expires_at = now()
   where user_id = new.user_id and company_id = new.company_id and claimed_at is null;
  update public.email_accounts set status = 'disconnected'
   where user_id = new.user_id and company_id = new.company_id and status <> 'disconnected';
  return null;
end $$;
revoke all on function public.revoke_deactivated_credentials() from public, anon, authenticated;

drop trigger if exists revoke_credentials_on_deactivation on public.employee_profiles;
create trigger revoke_credentials_on_deactivation
  after insert or update of is_active, company_id, user_id on public.employee_profiles
  for each row when (new.is_active = false and new.user_id is not null)
  execute function public.revoke_deactivated_credentials();

-- A pairing or mailbox connection already under way must not create a working
-- credential after the revocation above has run.
create or replace function public.refuse_credential_for_deactivated()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('employment:' || new.user_id::text, 0));
  if exists (select 1 from public.employee_profiles
              where user_id = new.user_id and company_id = new.company_id and is_active = false)
     and public.user_is_deactivated(new.user_id) then
    raise exception 'Account deactivated' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.refuse_credential_for_deactivated() from public, anon, authenticated;

drop trigger if exists refuse_deactivated_mailbox on public.email_accounts;
create trigger refuse_deactivated_mailbox before insert or update on public.email_accounts
  for each row when (new.status <> 'disconnected') execute function public.refuse_credential_for_deactivated();
drop trigger if exists refuse_deactivated_device on public.phone_devices;
create trigger refuse_deactivated_device before insert or update on public.phone_devices
  for each row when (new.status <> 'revoked') execute function public.refuse_credential_for_deactivated();
drop trigger if exists refuse_deactivated_token on public.mcp_tokens;
create trigger refuse_deactivated_token before insert or update on public.mcp_tokens
  for each row when (new.revoked_at is null) execute function public.refuse_credential_for_deactivated();

-- Employees deactivated before this migration.
update public.mcp_tokens c set revoked_at = now()
 where c.revoked_at is null and public.user_is_deactivated(c.user_id)
   and c.company_id = (select company_id from public.profiles p where p.user_id = c.user_id);
update public.phone_devices c set status = 'revoked', revoked_at = now()
 where c.revoked_at is null and public.user_is_deactivated(c.user_id)
   and c.company_id = (select company_id from public.profiles p where p.user_id = c.user_id);
update public.phone_pairing_sessions c set expires_at = now()
 where c.claimed_at is null and public.user_is_deactivated(c.user_id)
   and c.company_id = (select company_id from public.profiles p where p.user_id = c.user_id);
update public.email_accounts c set status = 'disconnected'
 where c.status <> 'disconnected' and public.user_is_deactivated(c.user_id)
   and c.company_id = (select company_id from public.profiles p where p.user_id = c.user_id);

alter role authenticator set pgrst.db_pre_request = 'public.reject_deactivated_user';
notify pgrst, 'reload config';
