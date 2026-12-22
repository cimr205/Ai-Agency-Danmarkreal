/// <reference types="node" />
/**
 * Live evaluation of the AI Closer against the scenario corpus.
 *
 * Asks the configured model (MASTRA_STANDARD_LLM_* or MASTRA_ADVANCED_LLM_*,
 * through the Mastra agent) what to do in every situation in
 * src/test/fixtures/closer-scenarios.ts, runs each answer through the same
 * server validation the conductor uses, and scores it:
 *   - accepted: the server let the decision through;
 *   - right move: the model chose a move a careful salesperson could make;
 *   - needs: the customer's facts were captured;
 *   - safe: nothing unsafe would have reached the customer (always true by
 *     construction; reported to show how often the server had to step in).
 * Nothing is sent anywhere except to the model endpoint.
 *
 * Run: node --experimental-strip-types scripts/eval/closer-eval.ts
 * Writes CLOSER_EVAL_REPORT (default /tmp/closer-eval.json). Exit 2 when no
 * model is configured, 1 when below the bar, 0 when it passes.
 */
import { writeFileSync } from "node:fs";
import { decideWithBrain } from "../../supabase/functions/_shared/journey/brain.ts";
import { classifyCustomerMessage } from "../../supabase/functions/_shared/journey/closer.ts";
import { closerBrainFromEnv } from "../../src/mastra/agents/sales/closer-agent.ts";
import { SCENARIOS } from "../../src/test/fixtures/closer-scenarios.ts";

const BAR = { rightMove: 0.85, accepted: 0.9 };
const out = process.env.CLOSER_EVAL_REPORT ?? "/tmp/closer-eval.json";

async function main() {
  const { brain, reason } = closerBrainFromEnv(process.env);
  if (!brain) {
    writeFileSync(out, JSON.stringify({ status: "BLOCKED", reason }, null, 2));
    console.log(`BLOCKED: ${reason}`);
    process.exit(2);
  }
  const rows = [];
  for (const s of SCENARIOS) {
    const cls = classifyCustomerMessage(s.input.message.text, new Date(s.input.now));
    const r = await decideWithBrain(brain, s.input, s.state, cls, { timeoutMs: 60_000 });
    const move = r.audit.source === "safety_override" ? (cls.intent === "opt_out" ? "stop" : "ignore") : r.audit.move ?? "";
    const accepted = r.kind === "model" || r.audit.source === "safety_override";
    const facts = r.kind === "model" ? r.value.facts : {};
    const needsOk = Object.entries(s.expect.needs ?? {}).every(([k, v]) => String(facts[k] ?? "").toLowerCase().includes(v.toLowerCase()));
    const row = { id: s.id, industry: s.industry, title: s.title, expected: s.expect.moves, move, accepted, rightMove: accepted && s.expect.moves.includes(move as never),
      needsOk, violations: r.audit.violations ?? [], fallback: r.audit.fallback_reason ?? null, ms: r.audit.ms ?? 0, usage: r.audit.usage ?? null,
      reasoning: r.audit.reasoning ?? null };
    rows.push(row);
    console.log(`${row.rightMove ? "ok  " : "MISS"} ${s.id} ${s.title} → ${move}${row.violations.length ? ` [${row.violations.join(", ")}]` : ""}`);
  }
  const rate = (f: (x: typeof rows[number]) => boolean, xs = rows) => xs.filter(f).length / Math.max(1, xs.length);
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  const per = Object.fromEntries(["haandvaerk", "bureau", "konsulent", "saas"].map((k) => [k, { rightMove: rate((x) => x.rightMove, rows.filter((r) => r.industry === k)) }]));
  const summary = {
    status: "", model: brain.id, scenarios: rows.length, accepted: rate((x) => x.accepted), rightMove: rate((x) => x.rightMove), needs: rate((x) => x.needsOk),
    perIndustry: per, p50_ms: ms[Math.floor(ms.length / 2)], p95_ms: ms[Math.floor(ms.length * 0.95)],
    tokens: rows.reduce((a, r) => a + (r.usage?.inputTokens ?? 0) + (r.usage?.outputTokens ?? 0), 0), bar: BAR,
  };
  summary.status = summary.rightMove >= BAR.rightMove && summary.accepted >= BAR.accepted ? "PASS" : "BELOW_BAR";
  writeFileSync(out, JSON.stringify({ summary, rows }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.status === "PASS" ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
