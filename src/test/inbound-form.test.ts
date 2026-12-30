import { describe, expect, it } from "vitest";
import {
  bodyTooLarge, clientIp, hashIp, normaliseOrigin, parseSubmission, publicResponse,
} from "../../supabase/functions/_shared/inboundForm";
import { reactToInboundLead } from "../../supabase/functions/_shared/inboundReaction";

const KEY = "frm_abcdefghijklmnopqrstuvwxyz012345";
const POLICY = "83000000-0000-0000-0000-0000000000f1";

describe("parseSubmission", () => {
  it("keeps known fields, trims and caps them, and drops the rest", () => {
    const r = parseSubmission({
      form: KEY, submission_id: "sub_12345678",
      fields: { name: "  Anne  ", email: "anne@kunde.dk", message: "x".repeat(5000), company_id: "spoofed", utm: { source: "fb", evil: "x" } },
      consent: { contact: true }, website: "", elapsed_ms: 4000,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.fields.name).toBe("Anne");
    expect((r.value.fields.message as string).length).toBe(4000);
    expect(r.value.fields).not.toHaveProperty("company_id");
    expect(r.value.fields.utm).toEqual({ source: "fb" });
    expect(r.value.consent).toEqual({ contact: true, marketing: false });
  });

  it("rejects a missing or malformed form key or submission id", () => {
    expect(parseSubmission({ form: "nope", submission_id: "sub_12345678" })).toEqual({ ok: false, error: "invalid_form_key" });
    expect(parseSubmission({ form: KEY, submission_id: "x" })).toEqual({ ok: false, error: "invalid_submission_id" });
    expect(parseSubmission([])).toEqual({ ok: false, error: "invalid_body" });
  });

  it("only treats consent as given when it is literally true", () => {
    const r = parseSubmission({ form: KEY, submission_id: "sub_12345678", consent: { contact: "true", marketing: 1 } });
    expect(r.ok && r.value.consent).toEqual({ contact: false, marketing: false });
  });
});

describe("public endpoint helpers", () => {
  it("answers spam like a success so bots learn nothing", () => {
    expect(publicResponse("rejected_spam")).toEqual(publicResponse("accepted"));
    expect(publicResponse("origin_not_allowed").http).toBe(403);
    expect(publicResponse("rate_limited").http).toBe(429);
    expect(publicResponse("something_else").http).toBe(500);
  });

  it("accepts only https origins and normalises them", () => {
    expect(normaliseOrigin("https://Www.Firma.dk")).toBe("https://www.firma.dk");
    expect(normaliseOrigin("http://firma.dk")).toBeNull();
    expect(normaliseOrigin("null")).toBeNull();
    expect(normaliseOrigin(null)).toBeNull();
  });

  it("limits the body size", () => {
    expect(bodyTooLarge("20000", 10)).toBe(true);
    expect(bodyTooLarge(null, 20000)).toBe(true);
    expect(bodyTooLarge("500", 500)).toBe(false);
  });

  it("hashes the IP with a salt and never returns it raw", async () => {
    const h = await hashIp("1.2.3.4", "salt");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("1.2.3.4");
    expect(await hashIp("1.2.3.4", "other")).not.toBe(h);
    expect(clientIp(new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" }))).toBe("9.9.9.9");
  });
});

// Minimal fake of the Supabase client calls reactToInboundLead makes.
function fakeDb(opts: { actor?: string | null; claim?: unknown; duplicate?: boolean; journey?: unknown; mailbox?: boolean }) {
  const calls: Array<{ op: string; table?: string; fn?: string; args?: unknown }> = [];
  const chain = (table: string, op: string, args?: unknown) => {
    calls.push({ op, table, args });
    const result = () => {
      if (table === "user_roles") return { data: opts.actor ? { user_id: opts.actor, role: "owner" } : null, error: null };
      if (table === "autopilot_actions" && op === "insert") {
        return opts.duplicate ? { data: null, error: { code: "23505", message: "dup" } } : { data: { id: "act-1", status: "awaiting_approval" }, error: null };
      }
      if (table === "autopilot_actions" && op === "select") return { data: { id: "act-existing" }, error: null };
      if (table === "sales_journeys") return { data: opts.journey ?? null, error: null };
      if (table === "email_accounts") return { data: opts.mailbox ? { id: "mb-1" } : null, error: null };
      if (table === "tasks") return { data: { id: "task-1" }, error: null };
      // The shared tasks.create executor checks the lead belongs to the company.
      if (table === "customers") return { data: { id: LEAD_ID }, error: null };
      return { data: null, error: null };
    };
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "limit", "is"]) c[m] = () => c;
    c.maybeSingle = async () => result();
    c.single = async () => result();
    c.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return c;
  };
  const db = {
    calls,
    from: (table: string) => ({
      select: () => chain(table, "select"),
      insert: (args: unknown) => chain(table, "insert", args),
      update: (args: unknown) => chain(table, "update", args),
    }),
    rpc: async (fn: string, args: unknown) => {
      calls.push({ op: "rpc", fn, args });
      if (fn === "claim_ai_action_by_policy") return { data: opts.claim, error: null };
      return { data: null, error: null };
    },
  };
  return db;
}

const LEAD_ID = "44444444-4444-4444-8444-444444444444";
const lead = { companyId: "c1", customerId: LEAD_ID, submissionId: "sub-1", eventId: "ev-1", name: "Anne", today: "2026-12-22" };

describe("reactToInboundLead", () => {
  it("creates the follow-up task at once when a policy allows tasks.create", async () => {
    const db = fakeDb({ actor: "owner-1", claim: { decision: "allow", claimed: true, policy_id: POLICY, policy_version: 1, reason: "policy_allows" } });
    const r = await reactToInboundLead(db, lead);
    expect(r).toEqual({ action: "task_created_by_policy", actionId: "act-1", taskId: "task-1" });
    expect(db.calls.find((c) => c.table === "tasks" && c.op === "insert")).toBeTruthy();
    expect(db.calls.find((c) => c.fn === "mark_inbound_first_action")?.args).toMatchObject({ _action: "task_created_by_policy" });
  });

  it("leaves the task for approval without a policy, and creates no task", async () => {
    const db = fakeDb({ actor: "owner-1", claim: { decision: "require_approval", reason: "no_policy", claimed: false } });
    const r = await reactToInboundLead(db, lead);
    expect(r).toEqual({ action: "approval_requested", actionId: "act-1", reason: "no_policy" });
    expect(db.calls.find((c) => c.table === "tasks")).toBeUndefined();
  });

  it("treats a malformed policy answer as needing approval", async () => {
    const db = fakeDb({ actor: "owner-1", claim: { decision: "allow", claimed: true } });
    const r = await reactToInboundLead(db, lead);
    expect(r.action).toBe("approval_requested");
    expect(db.calls.find((c) => c.table === "tasks")).toBeUndefined();
  });

  it("tells the team the AI is answering when the sales engine has the reply queued", async () => {
    const task = async (opts: Parameters<typeof fakeDb>[0]) => {
      const db = fakeDb({ actor: "owner-1", claim: { decision: "require_approval", claimed: false }, ...opts });
      await reactToInboundLead(db, lead);
      return (db.calls.find((c) => c.table === "autopilot_actions" && c.op === "insert")!.args as { payload: { title: string } }).payload.title;
    };
    const queued = { next_action: "closer.reply", blocked_reason: null, channel: "email" };
    expect(await task({ journey: queued, mailbox: true })).toBe("AI besvarer henvendelsen fra Anne – følg med");
    // Without a mailbox, or when the journey waits on a person, the human must answer.
    expect(await task({ journey: queued })).toBe("Svar på henvendelse fra Anne");
    expect(await task({ journey: { ...queued, blocked_reason: "owner" }, mailbox: true })).toBe("Svar på henvendelse fra Anne");
  });

  it("does nothing twice for a replayed submission", async () => {
    const db = fakeDb({ actor: "owner-1", duplicate: true });
    expect(await reactToInboundLead(db, lead)).toEqual({ action: "already_handled", actionId: "act-existing" });
    expect(db.calls.find((c) => c.fn === "claim_ai_action_by_policy")).toBeUndefined();
  });

  it("does not invent an actor when the tenant has no owner", async () => {
    expect(await reactToInboundLead(fakeDb({ actor: null }), lead)).toEqual({ action: "no_actor" });
  });
});
