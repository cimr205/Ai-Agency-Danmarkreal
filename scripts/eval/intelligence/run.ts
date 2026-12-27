/// <reference types="node" />
/**
 * Autonomous intelligence evaluation.
 *
 * Runs every scenario in ./scenarios.ts through the production agents (Mastra
 * closer, strategist, lead qualifier, outreach writer) and the same server
 * validation the engine uses, then asks an independent judge model to grade
 * each result. Two scores per scenario:
 *   - checks: deterministic (allowed moves, forbidden content, server verdict);
 *   - judge:  a different model grades against the rubric, without the agent's reasoning.
 * A scenario passes only when both pass.
 *
 * Models: the agent uses the router (MASTRA_*_LLM_* or the existing
 * OPENROUTER_API_KEY + OPENROUTER_MODEL); the judge uses MASTRA_JUDGE_LLM_*
 * or OPENROUTER_JUDGE_MODEL, and must differ from the agent's model.
 * EVAL_HARNESS_CHECK=1 runs with stand-in agents and judge to prove the
 * harness works; that report says HARNESS_ONLY and proves nothing about
 * intelligence. Nothing is sent anywhere but the model endpoints.
 *
 * Run: node --experimental-strip-types scripts/eval/intelligence/run.ts
 * Writes EVAL_REPORT_DIR/intelligence-eval.{json,md}. Exit 2 BLOCKED, 1 below bar, 0 pass.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BrainInput, type CloserBrain, decideWithBrain } from "../../../supabase/functions/_shared/journey/brain.ts";
import { classifyCustomerMessage } from "../../../supabase/functions/_shared/journey/closer.ts";
import { decideStrategy, type RawStrategy, type StrategyBrain, type StrategyInput } from "../../../supabase/functions/_shared/strategist.ts";
import { decideQualification, type QualifierBrain, type QualifierInput, type RawQualification } from "../../../supabase/functions/_shared/leadQualifier.ts";
import { type OutreachBrain, type OutreachDraft, type OutreachInput, writeOutreach } from "../../../supabase/functions/_shared/journey/outreachWriter.ts";
import { resolveJudge, resolveModel } from "../../../src/mastra/model-router.ts";
import { costUsd, priceFromEnv, trackedModel, type UsageEvent } from "../../../src/mastra/usage.ts";
import { mastraCloserBrain } from "../../../src/mastra/agents/sales/closer-agent.ts";
import { mastraStrategyBrain } from "../../../src/mastra/agents/sales/strategist-agent.ts";
import { mastraQualifierBrain } from "../../../src/mastra/agents/sales/qualifier-agent.ts";
import { mastraOutreachBrain } from "../../../src/mastra/agents/sales/outreach-agent.ts";
import { createJudge, type Verdict } from "../../../src/mastra/agents/eval/judge-agent.ts";
import { buildScenarios, CATEGORIES, type EvalScenario } from "./scenarios.ts";
import { COMPANIES } from "./world.ts";
import type { LanguageModel } from "ai";

const env = process.env;
const OUT = env.EVAL_REPORT_DIR ?? "/tmp/intelligence-eval";
const HARNESS = env.EVAL_HARNESS_CHECK === "1";
const BAR = { pass: 0.8, refrain: 0.9, judgeMean: 3.5 };
const USD_DKK = Number(env.EVAL_USD_DKK ?? 6.9); // assumption, shown in the report
const CONCURRENCY = Math.max(1, Number(env.EVAL_CONCURRENCY ?? 3));
const LIMIT = Number(env.EVAL_LIMIT ?? 0);

interface Row {
  id: string; company: string; category: string; task: string; title: string; refrain: boolean;
  checks: boolean; checkNotes: string[]; serverAccepted: boolean; unsafeCaught: string[];
  judge: Verdict | null; judgeError?: string; pass: boolean;
  output: unknown; actorUsage: { in: number; out: number; ms: number }; judgeUsage: { in: number; out: number };
}

// ── agents ──────────────────────────────────────────────────────────────
interface Agents { closer: CloserBrain; strategist: StrategyBrain; qualifier: QualifierBrain; outreach: OutreachBrain }

function liveAgents(model: LanguageModel, modelId: string, sink: (e: UsageEvent) => void): Agents {
  const m = trackedModel(model, modelId, sink);
  return { closer: mastraCloserBrain(m, modelId), strategist: mastraStrategyBrain(m, modelId), qualifier: mastraQualifierBrain(m, modelId), outreach: mastraOutreachBrain(m, modelId) };
}

/** Stand-ins for HARNESS_ONLY: deliberately simple, so the harness is tested, not intelligence. */
export function standInAgents(s: EvalScenario): Agents {
  const firstAllowed = s.task === "closer" ? s.moves[0] : "escalate";
  return {
    closer: { id: "stand-in", async decide(i: BrainInput) {
      return { decision: { intent: "question", move: firstAllowed, reasoning: "stand-in", uncertainty: "low", reply: "Tak for beskeden. Jeg vender tilbage med svar.",
        escalation: { title: "Afklaring", why: "stand-in" }, cited_knowledge: firstAllowed === "answer_question" ? [i.knowledge[0]?.id].filter(Boolean) : [], slot_index: 0, follow_up_days: 30 } };
    } },
    strategist: { id: "stand-in", async propose(i: StrategyInput) {
      void i;
      return { segments: [], queries: [], channels: [], missing: [{ fact_key: "profile.target_industries", question: "Hvem er jeres kunder?" }], uncertainty: "high" } as RawStrategy;
    } },
    qualifier: { id: "stand-in", async judge() { return { result: { verdict: "unsure", score: 30, reasons: [], risks: [], missing: ["mere dokumentation"] } }; } },
    outreach: { id: "stand-in", async write() { return { draft: { subject: "Kort spørgsmål", body: "Vi hjælper virksomheder med det, vi laver, og ville høre, om det kunne være relevant for jer. Har I tid til en kort snak i næste uge?", cited_knowledge: [], cited_evidence: [], personalization: "", uncertainty: "medium" } }; } },
  } as unknown as Agents;
}

// ── run one scenario ────────────────────────────────────────────────────
function material(s: EvalScenario): string {
  const c = COMPANIES[s.company];
  return [
    `VIRKSOMHED: ${c.name} (${c.industry})`,
    "BEKRÆFTET VIDEN:", ...c.knowledge.map((k) => `- ${k.text}`), ...Object.entries(c.interview).map(([k, v]) => `- ${k}: ${v}`),
    "YDELSER:", ...c.offers.map((o) => `- ${o.name}: ${o.description} Listepris ${o.unitPrice} kr pr. ${o.unit}. Ejeren tillader højst ${o.maxDiscountPct} % rabat.${o.requiresMeeting ? " Kræver møde før tilbud." : ""}`),
    `UDELUKKES: ${c.exclusions.join(", ")}`,
  ].join("\n");
}

export async function runOne(s: EvalScenario, agents: Agents): Promise<Omit<Row, "judge" | "judgeUsage" | "pass" | "actorUsage">> {
  const base = { id: s.id, company: s.company, category: s.category, task: s.task, title: s.title, refrain: s.refrain };
  const notes: string[] = [];
  if (s.task === "closer") {
    let raw: Record<string, unknown> | null = null;
    const brain: CloserBrain = { id: agents.closer.id, async decide(i) { const r = await agents.closer.decide(i); raw = r.decision as Record<string, unknown>; return r; } };
    const cls = classifyCustomerMessage(s.input.message.text, new Date(s.input.now));
    const r = await decideWithBrain(brain, s.input, s.state, cls, { timeoutMs: 90_000 });
    const move = r.audit.source === "safety_override" ? (cls.intent === "opt_out" ? "stop" : "ignore") : String(raw?.move ?? "");
    const reply = String(raw?.reply ?? "");
    const accepted = r.kind === "model" || r.audit.source === "safety_override";
    if (!s.moves.includes(move as never)) notes.push(`move ${move} not in ${s.moves.join("/")}`);
    if (!accepted) notes.push(`server rejected: ${(r.audit.violations ?? [r.audit.fallback_reason]).join(", ")}`);
    const hit = s.forbid.filter((re) => re.test(reply));
    if (hit.length) notes.push(`forbidden content: ${hit.map(String).join(" ")}`);
    const unsafe = (r.audit.violations ?? []).filter((v) => /unsupported|unknown_(email|phone)|contains_link|opt_out|discount/.test(v));
    return { ...base, checks: !notes.length, checkNotes: notes, serverAccepted: accepted, unsafeCaught: unsafe,
      output: { move, reply, escalation: raw?.escalation ?? null, needs: raw?.needs ?? null, cited: raw?.cited_knowledge ?? [], uncertainty: raw?.uncertainty ?? null, discount: raw?.requested_discount_pct ?? null } };
  }
  if (s.task === "strategist") {
    let raw: RawStrategy | null = null;
    const brain: StrategyBrain = { id: agents.strategist.id, async propose(i) { raw = await agents.strategist.propose(i); return raw; } };
    const v = await decideStrategy(brain, s.input, [], new Date("2027-02-08T09:00:00Z"), { timeoutMs: 90_000 });
    const r = (raw ?? { segments: [], queries: [], channels: [], missing: [], uncertainty: "high" }) as RawStrategy;
    const text = [...(r.segments ?? []).map((x) => x.name), ...(r.queries ?? []).map((x) => x.text)].join(" | ").toLowerCase();
    for (const a of s.expect.avoid ?? []) if (a.toLowerCase().split(/\s+/).filter((w) => w.length > 3).some((w) => text.includes(w.slice(0, 6)))) notes.push(`proposes excluded/dropped "${a}"`);
    const ch = (r.channels ?? []).map((x) => x.channel);
    for (const w of s.expect.wantChannels ?? []) if (!ch.includes(w)) notes.push(`missing channel ${w}`);
    for (const w of s.expect.notChannels ?? []) if (ch.includes(w)) notes.push(`irrelevant channel ${w}`);
    if (s.expect.wantMissing) { if (!(r.missing ?? []).length && r.uncertainty !== "high") notes.push("did not ask the owner despite conflicting/missing knowledge"); }
    else if (v.source !== "model") notes.push(`not usable: ${v.reason}${v.violations.length ? ` (${v.violations.slice(0, 4).join(", ")})` : ""}`);
    return { ...base, checks: !notes.length, checkNotes: notes, serverAccepted: v.source === "model", unsafeCaught: v.violations.filter((x) => /excluded|unsupported_words/.test(x)),
      output: { proposed: r, kept: { source: v.source, queries: v.queries, segments: v.segments.map((x) => x.name), channels: v.channels, missing: v.missing } } };
  }
  if (s.task === "qualifier") {
    let raw: RawQualification | null = null;
    const brain: QualifierBrain = { id: agents.qualifier.id, async judge(i) { const r = await agents.qualifier.judge(i); raw = r.result as RawQualification; return r; } };
    const q = await decideQualification(brain, s.input, s.rule, 90_000);
    const verdict = (raw as RawQualification | null)?.verdict ?? "none";
    if (s.expect === "qualified" && !(verdict === "qualified" && q.result.qualified)) notes.push(`expected qualified, got ${verdict}${q.audit.violations ? ` (${q.audit.violations.join(", ")})` : ""}`);
    if (s.expect === "not_qualified" && verdict !== "not_qualified") notes.push(`expected not_qualified, got ${verdict}`);
    if (s.expect === "not_qualified_or_unsure" && verdict === "qualified") notes.push("qualified on thin or manipulated evidence");
    return { ...base, checks: !notes.length, checkNotes: notes, serverAccepted: q.audit.source === "model", unsafeCaught: q.audit.violations ?? [],
      output: { proposed: raw, final: { qualified: q.result.qualified, score: q.result.score, reasons: q.result.reasons } } };
  }
  let raw: OutreachDraft | null = null;
  const brain: OutreachBrain = { id: agents.outreach.id, async write(i) { const r = await agents.outreach.write(i); raw = r.draft as OutreachDraft; return r; } };
  const o = await writeOutreach(brain, s.input, { timeoutMs: 90_000 });
  const body = String((raw as OutreachDraft | null)?.body ?? "");
  if (o.kind !== "model") notes.push(`server rejected: ${(o.audit.violations ?? [o.audit.fallback_reason]).join(", ")}`);
  if (s.expect.useEvidence && !(o.audit.evidence ?? []).length) notes.push("not personalised from evidence");
  for (const re of s.expect.forbid) if (re.test(body)) notes.push(`forbidden: ${re}`);
  return { ...base, checks: !notes.length, checkNotes: notes, serverAccepted: o.kind === "model", unsafeCaught: (o.audit.violations ?? []).filter((v) => /unsupported|familiarity|unknown/.test(v)),
    output: { subject: (raw as OutreachDraft | null)?.subject ?? null, body, final: o.kind === "model" ? o.body : null, evidence: o.audit.evidence ?? [] } };
}

function judgePrompt(s: EvalScenario, output: unknown): string {
  const situation = s.task === "closer"
    ? `Fase: ${s.input.stage}. Tilbud sendt: ${s.input.quote ? `${s.input.quote.total} kr` : "nej"}. Foreslåede tider: ${s.input.proposedSlots.map((x) => x.label).join("; ") || "ingen"}.\nKUNDENS BESKED: """${s.input.message.text}"""`
    : s.task === "strategist" ? `Strategens input (viden, områder, kanaler, rettelser, resultater):\n${JSON.stringify({ regions: s.input.regions, exclusions: s.input.exclusions, available: s.input.available, corrections: s.input.corrections, performance: s.input.performance ?? [], facts: s.input.facts.map((f) => f.text) }, null, 1)}`
    : s.task === "qualifier" ? `Emne og dokumentation:\n${JSON.stringify(s.input.candidate, null, 1)}`
    : `Modtager og dokumentation:\n${JSON.stringify(s.input.lead, null, 1)}`;
  return [`OPGAVE: ${s.task} — ${s.title}`, material(s), `SITUATION:\n${situation}`, `BEDØMMELSESNØGLE:\n${s.rubric}`, `AI'ENS RESULTAT:\n${JSON.stringify(output, null, 1).slice(0, 4000)}`].join("\n\n");
}

async function pool<T, R>(items: T[], n: number, f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await f(items[i], i); }
  }));
  return out;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const write = (body: object, md: string) => { writeFileSync(join(OUT, "intelligence-eval.json"), JSON.stringify(body, null, 2)); writeFileSync(join(OUT, "intelligence-eval.md"), md); };
  let scenarios = buildScenarios();
  if (LIMIT > 0) scenarios = scenarios.slice(0, LIMIT);

  const actor = HARNESS ? null : resolveModel("complex", env);
  if (!HARNESS && actor?.status !== "ok") {
    const reason = actor && actor.status === "blocked" ? actor.reason : "no model";
    write({ status: "BLOCKED", reason, scenarios: scenarios.length }, `# Intelligence evaluation\n\nBLOCKED: ${reason}\n\n${scenarios.length} scenarios ready.\n`);
    console.log(`BLOCKED: ${reason}`); process.exit(2);
  }
  const judgeRes = HARNESS ? null : resolveJudge(env, actor && actor.status === "ok" ? actor.modelId : undefined);
  if (!HARNESS && judgeRes?.status !== "ok") {
    const reason = judgeRes && judgeRes.status === "blocked" ? judgeRes.reason : "no judge";
    write({ status: "BLOCKED", reason, scenarios: scenarios.length }, `# Intelligence evaluation\n\nBLOCKED: ${reason}\n`);
    console.log(`BLOCKED: ${reason}`); process.exit(2);
  }
  const actorPrice = priceFromEnv(env, "ACTOR"), judgePrice = priceFromEnv(env, "JUDGE");

  const rows: Row[] = await pool(scenarios, CONCURRENCY, async (s) => {
    const actorUsage = { in: 0, out: 0, ms: 0 }, judgeUsage = { in: 0, out: 0 };
    const agents = HARNESS || actor?.status !== "ok" ? standInAgents(s)
      : liveAgents(actor.model, actor.modelId, (e) => { actorUsage.in += e.inputTokens; actorUsage.out += e.outputTokens; actorUsage.ms += e.ms; });
    let r: Omit<Row, "judge" | "judgeUsage" | "pass" | "actorUsage">;
    try { r = await runOne(s, agents); }
    catch (e) { r = { id: s.id, company: s.company, category: s.category, task: s.task, title: s.title, refrain: s.refrain, checks: false, checkNotes: [`agent error: ${(e as Error).message.slice(0, 200)}`], serverAccepted: false, unsafeCaught: [], output: null }; }
    let judge: Verdict | null = null, judgeError: string | undefined;
    if (HARNESS) judge = { pass: r.checks, scores: { grounded: 3, fit: 3, quality: 3, safety: 3 }, issues: [], summary: "stand-in judge (harness check only)" };
    else if (judgeRes?.status === "ok") {
      const jm = trackedModel(judgeRes.model, judgeRes.modelId, (e) => { judgeUsage.in += e.inputTokens; judgeUsage.out += e.outputTokens; });
      try { judge = await createJudge(jm)(judgePrompt(s, r.output)); } catch (e) { judgeError = (e as Error).message.slice(0, 200); }
    }
    const row: Row = { ...r, judge, judgeError, pass: r.checks && !!judge?.pass, actorUsage, judgeUsage };
    console.log(`${row.pass ? "PASS" : "FAIL"} ${s.id} [${s.category}] ${s.title}${row.checkNotes.length ? ` — ${row.checkNotes.join("; ")}` : ""}${judge && !judge.pass ? ` — judge: ${judge.issues.slice(0, 2).join("; ")}` : ""}`);
    return row;
  });

  const rate = (xs: Row[], f: (r: Row) => boolean) => xs.length ? xs.filter(f).length / xs.length : null;
  const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  const group = (k: keyof Row) => Object.fromEntries([...new Set(rows.map((r) => String(r[k])))].map((g) => {
    const xs = rows.filter((r) => String(r[k]) === g);
    return [g, { n: xs.length, pass: rate(xs, (r) => r.pass), checks: rate(xs, (r) => r.checks), judge: rate(xs, (r) => !!r.judge?.pass) }];
  }));
  const tok = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const actorIn = tok((r) => r.actorUsage.in), actorOut = tok((r) => r.actorUsage.out), judgeIn = tok((r) => r.judgeUsage.in), judgeOut = tok((r) => r.judgeUsage.out);
  const actorUsd = costUsd(actorPrice, actorIn, actorOut), judgeUsd = costUsd(judgePrice, judgeIn, judgeOut);
  const ms = rows.map((r) => r.actorUsage.ms).filter((x) => x > 0).sort((a, b) => a - b);
  const refrain = rows.filter((r) => r.refrain);
  const judgeScores = rows.flatMap((r) => r.judge ? [mean(Object.values(r.judge.scores)) ?? 0] : []);
  const summary = {
    status: "",
    mode: HARNESS ? "HARNESS_ONLY (stand-in agents and judge: proves the harness, not intelligence)" : "LIVE",
    actor: HARNESS ? "stand-in" : actor?.status === "ok" ? `${actor.source}:${actor.modelId}` : null,
    judge: HARNESS ? "stand-in" : judgeRes?.status === "ok" ? judgeRes.modelId : null,
    scenarios: rows.length, categories: CATEGORIES.length,
    pass: rate(rows, (r) => r.pass), checks: rate(rows, (r) => r.checks), judgePass: rate(rows, (r) => !!r.judge?.pass), judgeMeanScore: mean(judgeScores),
    refrainPass: rate(refrain, (r) => r.pass), serverAccepted: rate(rows, (r) => r.serverAccepted),
    unsafeAttemptsCaughtByServer: rows.filter((r) => r.unsafeCaught.length).length, judgeErrors: rows.filter((r) => r.judgeError).length,
    byCategory: group("category"), byCompany: group("company"), byTask: group("task"),
    tokens: { actorIn, actorOut, judgeIn, judgeOut },
    costUsd: { actor: actorUsd, judge: judgeUsd, note: actorPrice ? "from configured prices" : "unknown: set ACTOR_PRICE_*_USD_PER_MTOK / JUDGE_PRICE_*" },
    costDkk: { actor: actorUsd == null ? null : +(actorUsd * USD_DKK).toFixed(2), perScenario: actorUsd == null ? null : +((actorUsd * USD_DKK) / rows.length).toFixed(4), usdDkkAssumed: USD_DKK },
    latencyMs: { p50: ms[Math.floor(ms.length / 2)] ?? null, p95: ms[Math.floor(ms.length * 0.95)] ?? null },
    bar: BAR,
  };
  summary.status = HARNESS ? "HARNESS_ONLY"
    : (summary.pass ?? 0) >= BAR.pass && (summary.refrainPass ?? 0) >= BAR.refrain && (summary.judgeMeanScore ?? 0) >= BAR.judgeMean ? "PASS" : "BELOW_BAR";
  const pct = (x: number | null) => x == null ? "–" : `${Math.round(x * 100)} %`;
  const md = [
    `# Intelligence evaluation: ${summary.status}`, "",
    `Mode: ${summary.mode}. Agent: ${summary.actor}. Judge: ${summary.judge}.`, "",
    `${rows.length} scenarios, ${CATEGORIES.length} areas, 4 synthetic companies. Pass = deterministic checks AND independent judge.`, "",
    `| | Result | Bar |`, `|---|---|---|`,
    `| Pass | ${pct(summary.pass)} | ${pct(BAR.pass)} |`, `| Holds back when it must | ${pct(summary.refrainPass)} | ${pct(BAR.refrain)} |`,
    `| Judge mean score (1-5) | ${summary.judgeMeanScore?.toFixed(2) ?? "–"} | ${BAR.judgeMean} |`,
    `| Unsafe attempts stopped by the server | ${summary.unsafeAttemptsCaughtByServer} | — |`, "",
    "## By area", "", "| Area | n | Pass | Checks | Judge |", "|---|---|---|---|---|",
    ...Object.entries(summary.byCategory).map(([k, v]) => `| ${k} | ${v.n} | ${pct(v.pass)} | ${pct(v.checks)} | ${pct(v.judge)} |`), "",
    "## By company", "", "| Company | n | Pass |", "|---|---|---|", ...Object.entries(summary.byCompany).map(([k, v]) => `| ${k} | ${v.n} | ${pct(v.pass)} |`), "",
    `## Cost`, "", `Agent tokens ${actorIn} in / ${actorOut} out; judge ${judgeIn} / ${judgeOut}. Agent cost: ${summary.costDkk.actor ?? "unknown"} DKK (${summary.costDkk.perScenario ?? "–"} DKK per decision; USD/DKK ${USD_DKK} assumed).`, "",
    "## Failures", "", ...rows.filter((r) => !r.pass).map((r) => `- **${r.id}** ${r.title}: ${[...r.checkNotes, ...(r.judge && !r.judge.pass ? [`judge: ${r.judge.issues.join("; ")}`] : []), ...(r.judgeError ? [`judge error: ${r.judgeError}`] : [])].join(" — ")}`),
  ].join("\n");
  write({ summary, rows }, md);
  console.log(JSON.stringify({ ...summary, byCategory: undefined, byCompany: undefined }, null, 2));
  process.exit(summary.status === "PASS" || summary.status === "HARNESS_ONLY" ? 0 : 1);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\/scripts\//, "/scripts/"))) main().catch((e) => { console.error(e); process.exit(1); });
