-- The growth strategist's validated strategy for a mission. Saved inside
-- research_state, so the research step searches with it. A model strategy
-- restarts the search with its queries (stored leads are deduplicated);
-- a fallback keeps the current search.
--
-- Rollback: drop function save_mission_strategy.

create or replace function public.save_mission_strategy(_mission_id uuid, _company_id uuid, _strategy jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_state jsonb;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if jsonb_typeof(_strategy) <> 'object' or (_strategy ->> 'source') not in ('model', 'fallback')
     or jsonb_typeof(_strategy -> 'queries') <> 'array' or coalesce(_strategy ->> 'factsHash', '') !~ '^[0-9a-f]{16}$' then
    raise exception 'Invalid strategy' using errcode = '22023';
  end if;
  update public.growth_missions
     set research_state = case when _strategy ->> 'source' = 'model'
           then (coalesce(research_state, '{}'::jsonb) - 'queries' - 'queryIndex' - 'offset' - 'braveDone' - 'done') || jsonb_build_object('strategy', _strategy)
           else coalesce(research_state, '{}'::jsonb) || jsonb_build_object('strategy', _strategy) end,
         updated_at = now()
   where id = _mission_id and company_id = _company_id and status = 'active'
  returning research_state into v_state;
  if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;
  return v_state -> 'strategy';
end; $$;
revoke all on function public.save_mission_strategy(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.save_mission_strategy(uuid,uuid,jsonb) to service_role;
