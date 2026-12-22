-- One decision, wherever it is made. An owner may approve or reject a sales
-- journey's action in the Control Room or on the existing approval page
-- (Operating Manager). Either way the Control Room request closes and the
-- journey resumes; the conductor, not the approval page, performs the action,
-- so it runs exactly once through the same gate.
create or replace function public.trg_journey_action_decided() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_req public.control_room_requests;
begin
  if new.entity_type is distinct from 'sales_journey' or new.status is not distinct from old.status
     or new.status not in ('approved', 'rejected') then
    return new;
  end if;
  update public.control_room_requests set
    status = case when new.status = 'approved' then 'approved_once' else 'rejected' end,
    decided_by = coalesce(new.approved_by, new.reviewed_by), decided_at = now(),
    decision = jsonb_build_object('via', 'autopilot_action')
   where autopilot_action_id = new.id and status = 'open'
  returning * into v_req;
  if v_req.id is not null and v_req.journey_id is not null then
    update public.sales_journeys set
      blocked_reason = case when new.status = 'rejected' and v_req.safe_alternative is null then 'owner_rejected' else null end,
      next_action = case when new.status = 'rejected' and v_req.safe_alternative is not null then v_req.safe_alternative else next_action end,
      next_action_at = now(), attempts = 0, updated_at = now()
     where id = v_req.journey_id;
  end if;
  return new;
end; $$;
revoke all on function public.trg_journey_action_decided() from public, anon, authenticated;
drop trigger if exists journey_action_decided on public.autopilot_actions;
create trigger journey_action_decided after update of status on public.autopilot_actions
  for each row execute function public.trg_journey_action_decided();
