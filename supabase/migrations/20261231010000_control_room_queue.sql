-- One owner inbox. Everything that waits for the owner lives in different
-- tables: AI actions (autopilot_actions), sales-engine requests
-- (control_room_requests), Growth OS approvals (growth_approval_requests),
-- overdue invoices, blocked sales journeys and failed workflow steps. This
-- function lists them together, newest first within each severity, with a
-- link to the screen where each one is handled.
--
-- SECURITY INVOKER: every table is read through the caller's own RLS. The
-- company filter on top keeps the inbox to the caller's workspace even for a
-- role whose RLS sees more. No payloads leave this function, only a title,
-- an amount and its currency. Amounts are never added across currencies.
--
-- Dedupe:
-- * a sales-engine request that points at an AI action replaces that action;
-- * a blocked journey with an open request (dead letter, permission, missing
--   fact) is shown as that request, not twice.
--
-- Module restrictions (module_restrictions, as useMyModuleAccess and the route
-- guard read them): a row blocks that module for the user, unless they are an
-- owner, company admin or system admin. Each kind belongs to the module of the
-- screen it links to (pathToModule): overdue invoices to finance; AI actions,
-- sales-engine requests, blocked journeys and workflow failures to system
-- (workspace/*); Growth OS approvals to none. A blocked module's rows are left
-- out, and are not counted.
--
-- AI actions are listed only in the statuses the Operating Manager can decide
-- (proposed, awaiting_approval; claim_ai_action_execution), and link to that
-- action by id: its list holds only the latest 60.
--
-- total_count is the whole queue; kind_count is the row's kind across the
-- whole queue, so the per-kind chips stay right past the page limit.
--
-- Overdue follows 20261230050001: from the day after the due date by the
-- Danish calendar, and only while something is still owed after completed,
-- unreversed payments.
create or replace function public.get_control_room_queue(_limit integer default 50, _offset integer default 0)
returns table (
  kind text,
  source_id uuid,
  action_id uuid,
  title text,
  created_at timestamptz,
  severity text,
  amount numeric,
  currency text,
  href text,
  total_count bigint,
  kind_count bigint
)
language sql
stable
security invoker
set search_path = public
as $function$
  with me as (
    select public.get_user_company_id(auth.uid()) as company_id
  ),
  blocked as (
    -- The caller's blocked modules; owners and admins have none.
    select coalesce(array_agg(m.module), '{}'::text[]) as modules
      from public.module_restrictions m
     where m.user_id = auth.uid()
       and not exists (select 1 from public.user_roles ur, me
                        where ur.user_id = auth.uid() and ur.role::text in ('owner', 'company_admin', 'system_admin')
                          and (ur.company_id = me.company_id or ur.company_id is null))
  ),
  today as (
    select (now() at time zone 'Europe/Copenhagen')::date as d
  ),
  open_requests as (
    select r.*
      from public.control_room_requests r, me
     where r.company_id = me.company_id and r.status = 'open'
  ),
  items as (
    -- AI actions waiting for a decision, unless a sales-engine request covers them.
    select 'ai_action'::text as kind, a.id as source_id, a.id as action_id, a.headline as title, a.created_at,
           case when a.risk_level in ('high', 'critical') then 'high' when a.risk_level = 'low' then 'low' else 'medium' end as severity,
           null::numeric as amount, null::text as currency, 'workspace/operating-manager?action=' || a.id as href,
           'system'::text as module
      from public.autopilot_actions a, me
     where a.company_id = me.company_id
       and a.status in ('awaiting_approval', 'proposed')
       and not exists (select 1 from open_requests r where r.autopilot_action_id = a.id)

    union all
    select 'sales_request', r.id, r.autopilot_action_id, r.title, r.created_at,
           case when r.kind in ('dead_letter', 'escalation') then 'high' else 'medium' end,
           r.amount, r.currency, 'workspace/sales-engine', 'system'
      from open_requests r

    union all
    select 'growth_approval', g.id, null, g.summary, g.requested_at,
           case when g.level >= 3 then 'high' when g.level = 2 then 'medium' else 'low' end,
           null, null, 'growth-os/approvals', null
      from public.growth_approval_requests g, me
     where g.company_id = me.company_id and g.status = 'pending' and g.expires_at > now()

    union all
    select 'overdue_invoice', o.id, null, o.invoice_number, o.overdue_since,
           case when o.days_overdue > 30 then 'high' else 'medium' end,
           o.outstanding, o.currency, 'finance/invoices', 'finance'
      from (
        select i.id, i.invoice_number, i.currency,
               ((i.due_date + 1)::timestamp at time zone 'Europe/Copenhagen') as overdue_since,
               (today.d - i.due_date) as days_overdue,
               greatest(i.amount - coalesce((select sum(p.amount) from public.payments p
                  where p.invoice_id = i.id and p.status = 'completed' and p.reversed_at is null), 0), 0) as outstanding
          from public.invoices i, me, today
         where i.company_id = me.company_id
           and i.status in ('sent', 'overdue') and i.voided_at is null
           and i.due_date is not null and i.due_date < today.d
      ) o
     where o.outstanding > 0

    union all
    select 'blocked_journey', j.id, null, coalesce(c.name, j.channel), j.updated_at,
           case when j.blocked_reason = 'dead_letter' then 'high' else 'medium' end,
           null, null, 'workspace/sales-engine', 'system'
      from public.sales_journeys j
      join me on j.company_id = me.company_id
      left join public.customers c on c.id = j.customer_id
     where j.blocked_reason is not null
       and j.stage not in ('paid', 'disqualified', 'opted_out', 'rejected', 'expired', 'refunded', 'lost')
       and not exists (select 1 from open_requests r where r.journey_id = j.id)

    union all
    -- Read-only: shown so the owner knows, fixed in Workflow Studio.
    select 'workflow_failure', s.id, null, s.step_type, s.updated_at, 'high', null, null, 'workspace/studio', 'system'
      from public.workflow_step_runs s
      join me on s.company_id = me.company_id
      join public.workflow_runs w on w.id = s.workflow_run_id
     where s.status in ('dead_letter', 'needs_attention')
       and w.status not in ('completed', 'cancelled')
  ),
  visible as (
    select i.* from items i, blocked b
     where i.module is null or not (i.module = any (b.modules))
  )
  select i.kind, i.source_id, i.action_id, i.title, i.created_at, i.severity, i.amount, i.currency, i.href,
         count(*) over () as total_count,
         count(*) over (partition by i.kind) as kind_count
    from visible i
   order by case i.severity when 'high' then 0 when 'medium' then 1 else 2 end, i.created_at desc, i.source_id
   limit least(greatest(coalesce(_limit, 50), 1), 200)
  offset greatest(coalesce(_offset, 0), 0);
$function$;

revoke all on function public.get_control_room_queue(integer, integer) from public, anon;
grant execute on function public.get_control_room_queue(integer, integer) to authenticated;
