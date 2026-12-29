-- The app subscribes to these tables, but only ai_signals, phone_call_commands
-- and phone_devices were published, so their live updates never arrived.
-- Every table here has RLS with SELECT policies limited to the caller's company
-- (or to system admins), which Realtime applies to inserts and updates.
-- user_sessions is left out on purpose: its heartbeat would be constant traffic.
--
-- Rollback: alter publication supabase_realtime drop table public.<name>;
do $$
declare
  t text;
begin
  foreach t in array array[
    'messages', 'workspace_events', 'autopilot_actions', 'voice_calls', 'voice_call_events',
    'companies', 'profiles', 'employee_profiles', 'cold_caller_usage'
  ] loop
    if to_regclass('public.' || t) is not null
      and exists (select 1 from pg_publication where pubname = 'supabase_realtime')
      and not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      )
    then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
