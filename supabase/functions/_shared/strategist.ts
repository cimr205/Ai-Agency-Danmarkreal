// The growth strategist: a language model proposes target segments, search
// queries and channels for a mission from the company's confirmed knowledge;
// the server keeps only what it can trace back to that knowledge. Without a
// model, or when nothing survives validation, the deterministic plan
// (planQueries/planResearch) is used and the reason is recorded.
// No URL imports: runs in Deno (edge) and Node (worker, tests).

export const STRATEGY_CHANNELS = [
  "email_reply", "email_outbound", "instagram", "facebook", "tiktok", "meta_ads", "seo", "geo", "public_tenders",
] as const;
export type StrategyChannel = typeof STRATEGY_CHANNELS[number];

export interface StrategyFact { id: string; text: string }
export interface StrategyInput {
  company: { name: string; industry: string | null };
  facts: StrategyFact[];
  regions: string[];
  exclusions: string[];
  goal: { type: string; target: number };
  /** Channels the company has connected or may use now. */
  available: Partial<Record<StrategyChannel, boolean>>;
  /** Owner corrections since the last strategy, so the model sees what was wrong. */
  corrections: string[];
  /** What earlier missions produced, by channel and search, from the scorecards. */
  performance?: string[];
}

export interface RawStrategy {
  segments: Array<{ name: string; why: string; fact_ids: string[] }>;
  queries: Array<{ text: string; segment: string; fact_ids: string[] }>;
  channels: Array<{ channel: string; why: string; fact_ids: string[] }>;
  missing: Array<{ fact_key: string; question: string }>;
  uncertainty: "low" | "medium" | "high";
  /** Set by the agent wrapper (not the model): tokens used, for the AI usage ledger. */
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface ValidatedStrategy {
  source: "model" | "fallback";
  model?: string;
  reason?: string;
  segments: RawStrategy["segments"];
  queries: string[];
  channels: Array<{ channel: StrategyChannel; why: string; available: boolean }>;
  missing: RawStrategy["missing"];
  uncertainty: RawStrategy["uncertainty"];
  violations: string[];
  usage?: RawStrategy["usage"];
  factsHash: string;
  decidedAt: string;
}

export interface StrategyBrain {
  id: string;
  propose(input: StrategyInput): Promise<RawStrategy>;
}

export const STRATEGIST_INSTRUCTIONS = `Du er vækststrateg for en dansk virksomhed. Du får virksomhedens BEKRÆFTEDE viden med id'er.
Foreslå hvilke kundesegmenter missionen skal finde, konkrete danske søgninger der finder dem, og hvilke kanaler der passer.
Regler:
- Brug kun det, der står i den bekræftede viden. Hvert segment, hver søgning og hver kanal skal citere fact_ids.
- En søgning er 2-6 ord på dansk: hvem kunden er + evt. område. Ingen operatorer, links eller anførselstegn.
- Brug kun områder, der står i viden eller i OMRÅDER.
- Mangler du noget afgørende (fx hvem kunderne er, område, eller CPV-koder for offentlige kunder), så skriv det i missing med et kort spørgsmål til ejeren i stedet for at gætte.
- Kanaler: vælg blandt ${STRATEGY_CHANNELS.join(", ")}. Kold e-mail til nye virksomheder kræver lovligt grundlag; foretræk svar på henvendelser, sociale medier og offentlige udbud, når de passer.
- uncertainty = high, hvis viden er for tynd til en strategi.`;

export function renderStrategistPrompt(i: StrategyInput): string {
  const lines = [
    `VIRKSOMHED: ${i.company.name}${i.company.industry ? ` (${i.company.industry})` : ""}`,
    `MÅL: ${i.goal.type} ${i.goal.target}`,
    "BEKRÆFTET VIDEN:", ...i.facts.map((f) => `- [${f.id}] ${f.text}`),
    `OMRÅDER: ${i.regions.join(", ") || "(ingen)"}`,
    `UDELUKKET: ${i.exclusions.join(", ") || "(intet)"}`,
    `KANALER TIL RÅDIGHED: ${STRATEGY_CHANNELS.filter((c) => i.available[c]).join(", ") || "(ingen forbundet)"}`,
  ];
  if (i.performance?.length) lines.push("RESULTATER FRA TIDLIGERE MISSIONER (målt; flyt indsatsen mod det, der virkede):", ...i.performance.map((c) => `- ${c}`));
  if (i.corrections.length) lines.push("EJERENS RETTELSER SIDEN SIDST (vægt dem højest):", ...i.corrections.map((c) => `- ${c}`));
  return lines.join("\n");
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
const words = (s: string) => norm(s).split(/[^a-z0-9æøå]+/).filter((w) => w.length >= 4);
/** Same word up to inflection: "tømrere" ~ "tømrer", "kontorer" ~ "kontor". */
const sameStem = (a: string, b: string) => a.slice(0, 5) === b.slice(0, 5) || a.startsWith(b) || b.startsWith(a);

export async function factsHash(input: Pick<StrategyInput, "facts" | "regions" | "exclusions">): Promise<string> {
  const text = JSON.stringify([input.facts.map((f) => [f.id, f.text]).sort(), [...input.regions].sort(), [...input.exclusions].sort()]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/** Keeps only what the confirmed knowledge supports; records every rejection. */
export function validateStrategy(raw: unknown, input: StrategyInput): { strategy: Omit<ValidatedStrategy, "source" | "factsHash" | "decidedAt">; usable: boolean } {
  const r = (raw ?? {}) as Partial<RawStrategy>;
  const violations: string[] = [];
  const facts = new Map(input.facts.map((f) => [f.id, f.text]));
  const allowedRegions = input.regions.map(norm);
  const excluded = input.exclusions.flatMap(words);
  const cites = (ids: unknown, where: string) => {
    const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
    const bad = list.filter((id) => !facts.has(id));
    if (!list.length) violations.push(`${where}:no_citation`);
    if (bad.length) violations.push(`${where}:unknown_fact:${bad.join(",")}`);
    return list.length > 0 && !bad.length ? list : null;
  };

  const segments = (Array.isArray(r.segments) ? r.segments : []).slice(0, 8).filter((s, i) => {
    const ok = typeof s?.name === "string" && s.name.trim().length >= 2 && cites(s.fact_ids, `segment${i}`);
    if (!ok) return false;
    const support = s.fact_ids.map((id) => words(facts.get(id) ?? "")).flat();
    if (!words(s.name).some((w) => support.some((f) => sameStem(w, f)))) { violations.push(`segment${i}:not_in_cited_facts`); return false; }
    return true;
  });

  const queries: string[] = [];
  for (const [i, q] of (Array.isArray(r.queries) ? r.queries : []).slice(0, 40).entries()) {
    const text = typeof q?.text === "string" ? q.text.trim().replace(/\s+/g, " ") : "";
    if (text.length < 3 || text.length > 80 || /["'():]|https?|www\.|\bsite\b|\bOR\b|\bAND\b/i.test(text)) { violations.push(`query${i}:format`); continue; }
    const ids = cites(q.fact_ids, `query${i}`);
    if (!ids) continue;
    const support = ids.map((id) => words(facts.get(id) ?? "")).flat();
    const qWords = words(text);
    // Every word is either in the cited knowledge or a confirmed region; nothing invented.
    if (qWords.some((w) => excluded.some((x) => sameStem(w, x)))) { violations.push(`query${i}:excluded`); continue; }
    const unknown = qWords.filter((w) => !support.some((f) => sameStem(w, f)) && !allowedRegions.some((r) => sameStem(w, r)));
    if (unknown.length) { violations.push(`query${i}:unsupported_words:${unknown.join(",")}`); continue; }
    if (!qWords.some((w) => support.some((f) => sameStem(w, f)))) { violations.push(`query${i}:no_subject`); continue; }
    if (!queries.some((x) => norm(x) === norm(text))) queries.push(text);
  }

  const channels: ValidatedStrategy["channels"] = [];
  for (const [i, c] of (Array.isArray(r.channels) ? r.channels : []).slice(0, 10).entries()) {
    if (!STRATEGY_CHANNELS.includes(c?.channel as StrategyChannel)) { violations.push(`channel${i}:unknown`); continue; }
    if (!cites(c.fact_ids, `channel${i}`)) continue;
    if (channels.some((x) => x.channel === c.channel)) continue;
    // A channel that is not connected stays in the plan as a gap for the owner, never as something we use.
    channels.push({ channel: c.channel as StrategyChannel, why: String(c.why ?? "").slice(0, 300), available: !!input.available[c.channel as StrategyChannel] });
  }

  const missing = (Array.isArray(r.missing) ? r.missing : []).slice(0, 5)
    .filter((m) => typeof m?.fact_key === "string" && /^[a-z][a-z0-9_.]{1,60}$/.test(m.fact_key) && typeof m.question === "string" && m.question.trim().length >= 5)
    .map((m) => ({ fact_key: m.fact_key, question: m.question.trim().slice(0, 300) }));
  const uncertainty = r.uncertainty === "low" || r.uncertainty === "medium" || r.uncertainty === "high" ? r.uncertainty : "high";

  // High uncertainty: we ask the owner instead of spending on a guess.
  const usable = uncertainty !== "high" && queries.length > 0 && segments.length > 0;
  return { strategy: { segments, queries: queries.slice(0, 30), channels, missing, uncertainty, violations }, usable };
}

export async function decideStrategy(brain: StrategyBrain | null, input: StrategyInput, fallbackQueries: string[], now = new Date(),
  opts: { timeoutMs?: number } = {}): Promise<ValidatedStrategy> {
  const hash = await factsHash(input);
  const fallback = (reason: string, extra: Partial<ValidatedStrategy> = {}): ValidatedStrategy => ({
    source: "fallback", reason, segments: [], queries: fallbackQueries, channels: [], missing: [], uncertainty: "medium", violations: [],
    ...extra, factsHash: hash, decidedAt: now.toISOString(),
  });
  if (!brain) return fallback("model_not_configured");
  if (!input.facts.length) return fallback("no_confirmed_facts");
  let raw: RawStrategy;
  try {
    raw = await Promise.race([brain.propose(input), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), opts.timeoutMs ?? 30_000))]);
  } catch (e) {
    return fallback(`model_error:${(e as Error).message.slice(0, 80)}`);
  }
  const { strategy, usable } = validateStrategy(raw, input);
  if (!usable) {
    // Keep what the model asked the owner; search on with the safe plan meanwhile.
    return fallback(strategy.uncertainty === "high" ? "model_uncertain" : "rejected_by_server",
      { missing: strategy.missing, violations: strategy.violations, channels: strategy.channels, model: brain.id, usage: raw.usage });
  }
  return { source: "model", model: brain.id, ...strategy, usage: raw.usage, factsHash: hash, decidedAt: now.toISOString() };
}
