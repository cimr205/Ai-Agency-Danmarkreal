-- Access that outlived its reason, a raceable limit, and two missing indexes.
--   ARCH-3 / SEC-2: an MCP token kept working after its owner left the company
--                   and behind the paywall. (Deactivation revokes it already,
--                   20261229180000; read-only users are limited in mcp-server.)
--   SEC-5: the access-code attempt limit counted first and wrote later.
--   DB-1 / DB-2: per-mail campaign counts and invoice payment lookups scanned.
--
-- Rollback: recreate resolve_mcp_token (20260818000002); drop functions
-- claim_access_code_attempt and record_access_code_redemption; drop indexes
-- email_delivery_jobs_campaign_status_idx and payments_invoice_id_idx.

create or replace function public.resolve_mcp_token(_token text)
returns table(company_id uuid, user_id uuid, token_id uuid)
language plpgsql security definer set search_path = public as $$
begin
  return query
    select t.company_id, t.user_id, t.id
      from public.mcp_tokens t
     where t.token_hash = encode(extensions.digest(_token, 'sha256'), 'hex') and t.revoked_at is null
       and exists (select 1 from public.profiles p where p.user_id = t.user_id and p.company_id = t.company_id)
       and not public.user_is_deactivated(t.user_id)
       and public.company_has_access(t.company_id)
     limit 1;
end; $$;
revoke all on function public.resolve_mcp_token(text) from public, anon, authenticated;
grant execute on function public.resolve_mcp_token(text) to service_role;

-- Counts and records one attempt under a lock, so parallel guesses cannot all
-- pass the limit. Returns the attempt's id, or null when the limit is reached.
-- The row is written as failed; the caller marks it successful on a match.
create or replace function public.claim_access_code_attempt(_user_id uuid, _company_id uuid, _max_per_hour integer)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  -- Always in this order, so two callers cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('access_code_company:' || _company_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('access_code_user:' || _user_id::text, 0));
  if (select count(*) from public.access_code_attempts a
       where a.user_id = _user_id and not a.success and a.created_at >= now() - interval '1 hour') >= _max_per_hour
     or (select count(*) from public.access_code_attempts a
       where a.company_id = _company_id and not a.success and a.created_at >= now() - interval '1 hour') >= _max_per_hour then
    return null;
  end if;
  insert into public.access_code_attempts(user_id, company_id, success) values (_user_id, _company_id, false) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.claim_access_code_attempt(uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.claim_access_code_attempt(uuid,uuid,integer) to service_role;

-- Records the redemption unless the code has been used by _max_companies other
-- companies. Null means no limit, which is what existing codes have.
create or replace function public.record_access_code_redemption(_company_id uuid, _user_id uuid, _fingerprint text, _max_companies integer default null)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('access_code:' || _fingerprint, 0));
  if _max_companies is not null and (select count(*) from public.access_code_redemptions r
       where r.code_fingerprint = _fingerprint and r.company_id <> _company_id) >= _max_companies then
    return false;
  end if;
  insert into public.access_code_redemptions(company_id, user_id, code_fingerprint)
  values (_company_id, _user_id, _fingerprint)
  on conflict (company_id) do update set user_id = excluded.user_id, code_fingerprint = excluded.code_fingerprint;
  return true;
end; $$;
revoke all on function public.record_access_code_redemption(uuid,uuid,text,integer) from public, anon, authenticated;
grant execute on function public.record_access_code_redemption(uuid,uuid,text,integer) to service_role;

create index if not exists email_delivery_jobs_campaign_status_idx on public.email_delivery_jobs (campaign_id, status);
create index if not exists payments_invoice_id_idx on public.payments (invoice_id);
