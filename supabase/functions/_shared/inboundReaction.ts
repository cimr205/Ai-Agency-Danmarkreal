// The first safe action after an inbound lead is stored: a follow-up task for
// the team. It goes through the same action queue and policy check as every
// other AI action: with a standing permission for tasks.create it is created
// at once; otherwise it waits in the Control Room for approval. No message is
// sent to the lead from here.
import { parsePolicyDecision } from "./actionPolicy.ts";
import type { Role } from "./actions/contracts.ts";
import { executeTaskCreate } from "./actions/tasks.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface InboundLead {
  companyId: string;
  customerId: string;
  submissionId: string;
  eventId: string | null;
  name: string;
  today: string; // YYYY-MM-DD in the tenant's zone
}

export type InboundReaction =
  | { action: "task_created_by_policy"; actionId: string; taskId: string }
  | { action: "approval_requested"; actionId: string; reason: string }
  | { action: "already_handled"; actionId: string }
  | { action: "no_actor" };

/** True when this customer's journey is queued to reply and nothing stops it. A failed read means no. */
async function salesEngineAnswers(db: Db, lead: InboundLead): Promise<boolean> {
  const { data: journey } = await db.from("sales_journeys").select("next_action,blocked_reason,channel")
    .eq("company_id", lead.companyId).eq("customer_id", lead.customerId).maybeSingle();
  if (journey?.next_action !== "closer.reply" || journey.blocked_reason) return false;
  const { data: settings } = await db.from("sales_autopilot_settings").select("paused,disabled_channels").eq("company_id", lead.companyId).maybeSingle();
  if (settings?.paused || (settings?.disabled_channels ?? []).includes(journey.channel)) return false;
  const { data: mailbox } = await db.from("email_accounts").select("id").eq("company_id", lead.companyId).eq("status", "connected").limit(1).maybeSingle();
  return !!mailbox;
}

export async function reactToInboundLead(db: Db, lead: InboundLead): Promise<InboundReaction> {
  const { data: actor } = await db.from("user_roles").select("user_id,role")
    .eq("company_id", lead.companyId).in("role", ["owner", "company_admin"]).limit(1).maybeSingle();
  if (!actor?.user_id) return { action: "no_actor" };

  const key = `inbound:${lead.submissionId}:followup`;
  // When the sales engine is about to answer, the task says so: two people
  // (one of them the AI) must not reply to the same message.
  const aiAnswers = await salesEngineAnswers(db, lead);
  const payload = {
    title: (aiAnswers ? `AI besvarer henvendelsen fra ${lead.name} – følg med` : `Svar på henvendelse fra ${lead.name}`).slice(0, 200),
    description: aiAnswers
      ? "Ny henvendelse fra hjemmesidens formular. Salgsmotoren forbereder svaret (godkend det i Kontrolrummet, hvis du bliver spurgt). Svarer du selv fra systemet, svarer den ikke også."
      : "Ny henvendelse fra hjemmesidens formular.",
    priority: "high",
    due_date: lead.today,
    lead_id: lead.customerId,
  };
  const { data: action, error } = await db.from("autopilot_actions").insert({
    company_id: lead.companyId, user_id: actor.user_id, action_id: key, idempotency_key: key,
    action_type: "tasks.create", category: "tasks", headline: "Følg op på ny henvendelse",
    status: "awaiting_approval", execution_function: "tasks.create", execution_payload: payload, payload,
    rationale: "En ny henvendelse kom ind via hjemmesiden.", suggested_by: "inbound", risk_level: "low",
    connector: "internal", triggered_by_event: lead.eventId, preview: { title: payload.title, fields: payload },
  }).select("id,status").single();
  if (error?.code === "23505") {
    const { data: existing } = await db.from("autopilot_actions").select("id")
      .eq("company_id", lead.companyId).eq("idempotency_key", key).single();
    return { action: "already_handled", actionId: existing?.id };
  }
  if (error) throw new Error(error.message);

  const { data: raw, error: claimError } = await db.rpc("claim_ai_action_by_policy", { _action_id: action.id, _company_id: lead.companyId });
  const decision = claimError ? null : parsePolicyDecision(raw);
  if (!decision?.claimed) {
    await db.rpc("mark_inbound_first_action", { _submission_id: lead.submissionId, _company_id: lead.companyId, _action: "approval_requested" });
    return { action: "approval_requested", actionId: action.id, reason: claimError ? "policy_check_failed" : decision!.reason };
  }

  let task: { id: string };
  try {
    const created = await executeTaskCreate({ db, companyId: lead.companyId, userId: actor.user_id, roles: [actor.role as Role] }, payload);
    task = { id: created.id };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.from("autopilot_actions").update({ status: "failed", failure_reason: message, updated_at: new Date().toISOString() })
      .eq("id", action.id).eq("company_id", lead.companyId);
    throw new Error(message);
  }
  const verification = { verified: true, handler: "tasks.create", executed_by: "policy", policy_id: decision.policyId, policy_version: decision.policyVersion, verified_at: new Date().toISOString() };
  await db.from("autopilot_actions").update({
    status: "completed", executed_at: new Date().toISOString(), updated_at: new Date().toISOString(), result: task, verification,
  }).eq("id", action.id).eq("company_id", lead.companyId).eq("status", "executing");
  await db.from("ai_action_audit").insert({
    company_id: lead.companyId, action_id: action.id, actor_user_id: null, event_type: "completed",
    from_status: "executing", to_status: "completed", agent_name: "inbound", detail: { result: task, verification },
  });
  await db.rpc("mark_inbound_first_action", { _submission_id: lead.submissionId, _company_id: lead.companyId, _action: "task_created_by_policy" });
  return { action: "task_created_by_policy", actionId: action.id, taskId: task.id };
}
