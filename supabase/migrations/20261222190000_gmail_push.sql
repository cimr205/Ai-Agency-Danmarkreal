-- Gmail push: each mailbox remembers its watch and the last history id a
-- push reported, so a sync can resume from there. A push only marks the
-- mailbox as changed; the mail is fetched by the normal sync.
--
-- Rollback: drop function record_gmail_push, save_gmail_watch;
-- alter table email_accounts drop column gmail_history_id, gmail_watch_expires_at,
-- gmail_watch_status, gmail_push_last_at, gmail_sync_requested_at.

alter table public.email_accounts
  add column if not exists gmail_history_id text,
  add column if not exists gmail_watch_expires_at timestamptz,
  add column if not exists gmail_watch_status text check (gmail_watch_status is null or gmail_watch_status in ('active', 'failed', 'not_configured')),
  add column if not exists gmail_push_last_at timestamptz,
  add column if not exists gmail_sync_requested_at timestamptz;

-- Returns the affected account and company, or null when no mailbox matches.
create or replace function public.record_gmail_push(_email text, _history_id text, _message_id text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_acc public.email_accounts; v_event uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if _history_id !~ '^\d{1,20}$' then raise exception 'Invalid history id' using errcode = '22023'; end if;
  select * into v_acc from public.email_accounts
   where lower(email_address) = lower(trim(_email)) and provider = 'gmail' and status = 'connected'
   order by updated_at desc nulls last limit 1 for update;
  if not found then return null; end if;
  update public.email_accounts set
    gmail_push_last_at = now(), gmail_sync_requested_at = now()
   where id = v_acc.id;
  v_event := public.emit_workspace_event(v_acc.company_id, 'gmail.mailbox.changed', 'gmail-push', 'email_account', v_acc.id::text,
    jsonb_build_object('history_id', _history_id), null::uuid, 'gmail-push:' || _message_id);
  return jsonb_build_object('account_id', v_acc.id, 'company_id', v_acc.company_id, 'event_id', v_event,
                            'start_history_id', v_acc.gmail_history_id);
end; $$;
revoke all on function public.record_gmail_push(text,text,text) from public, anon, authenticated;
grant execute on function public.record_gmail_push(text,text,text) to service_role;

create or replace function public.save_gmail_watch(_account_id uuid, _history_id text, _expires_at timestamptz, _status text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.email_accounts set
    gmail_watch_status = _status,
    gmail_watch_expires_at = coalesce(_expires_at, gmail_watch_expires_at),
    gmail_history_id = coalesce(gmail_history_id, _history_id)
   where id = _account_id;
end; $$;
revoke all on function public.save_gmail_watch(uuid,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.save_gmail_watch(uuid,text,timestamptz,text) to service_role;
