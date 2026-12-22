// The onboarding interview: a fixed, versioned catalog of what the system must
// know about a business before it acts for it. The interview asks only what is
// missing or contradicted; answers are stored as pending facts and become
// authoritative only when the owner confirms the summary.

export type MemoryClass = "business_fact" | "hard_policy" | "observation" | "strategy";

export interface InterviewTopic {
  key: string;
  memoryClass: MemoryClass;
  /** i18n key under interview.topics.<id> */
  id: string;
  /** Asked first when several are missing. Lower is earlier. */
  order: number;
  /** A topic can be answered by the website analysis instead of the owner. */
  websiteField?: string;
}

export const INTERVIEW_VERSION = 1;

export const INTERVIEW_TOPICS: InterviewTopic[] = [
  { key: "goal.primary", id: "goal", memoryClass: "strategy", order: 10 },
  { key: "profile.services", id: "services", memoryClass: "business_fact", order: 20, websiteField: "services" },
  { key: "profile.target_industries", id: "targetCustomers", memoryClass: "business_fact", order: 30, websiteField: "target_industries" },
  { key: "profile.exclusions", id: "exclusions", memoryClass: "hard_policy", order: 35 },
  { key: "profile.target_regions", id: "serviceArea", memoryClass: "business_fact", order: 40, websiteField: "target_regions" },
  { key: "pricing.list", id: "prices", memoryClass: "business_fact", order: 50 },
  { key: "pricing.currency_vat", id: "currencyVat", memoryClass: "hard_policy", order: 55 },
  { key: "pricing.min_margin", id: "minMargin", memoryClass: "hard_policy", order: 60 },
  { key: "pricing.max_discount", id: "maxDiscount", memoryClass: "hard_policy", order: 65 },
  { key: "capacity.current", id: "capacity", memoryClass: "business_fact", order: 70 },
  { key: "capacity.seasonality", id: "season", memoryClass: "business_fact", order: 75 },
  { key: "sales.best_leads", id: "bestLeads", memoryClass: "business_fact", order: 80 },
  { key: "sales.objections", id: "objections", memoryClass: "business_fact", order: 85 },
  { key: "profile.competitors", id: "competitors", memoryClass: "business_fact", order: 90, websiteField: "competitors" },
  { key: "profile.tone", id: "tone", memoryClass: "business_fact", order: 95, websiteField: "tone" },
  { key: "operations.opening_hours", id: "openingHours", memoryClass: "business_fact", order: 100 },
  { key: "operations.response_sla", id: "sla", memoryClass: "hard_policy", order: 105 },
  { key: "channels.access", id: "channels", memoryClass: "business_fact", order: 110 },
  { key: "compliance.contact_rules", id: "contactRules", memoryClass: "hard_policy", order: 120 },
];

export interface StoredFact {
  id: string;
  memory_key: string;
  approval_status: string;
  pending_value: unknown;
  valid_until: string | null;
}

export type TopicState = "missing" | "pending" | "conflict" | "expired" | "confirmed" | "rejected";

export function topicState(topic: InterviewTopic, facts: StoredFact[], now = new Date()): TopicState {
  const fact = facts.find((f) => f.memory_key === topic.key);
  if (!fact) return "missing";
  if (fact.approval_status === "rejected") return "rejected";
  if (fact.valid_until && new Date(fact.valid_until).getTime() <= now.getTime()) return "expired";
  if (fact.approval_status === "confirmed") return fact.pending_value != null ? "conflict" : "confirmed";
  return "pending";
}

/**
 * The next questions to ask: missing, rejected, expired or contradicted topics,
 * in catalog order. Pending answers are not asked again; they wait for the
 * owner's confirmation in the summary.
 */
export function nextQuestions(facts: StoredFact[], now = new Date(), limit = 3): InterviewTopic[] {
  return [...INTERVIEW_TOPICS]
    .sort((a, b) => a.order - b.order)
    .filter((t) => ["missing", "rejected", "expired", "conflict"].includes(topicState(t, facts, now)))
    .slice(0, limit);
}

export function interviewProgress(facts: StoredFact[], now = new Date()) {
  const states = INTERVIEW_TOPICS.map((t) => topicState(t, facts, now));
  return {
    total: states.length,
    confirmed: states.filter((s) => s === "confirmed").length,
    pending: states.filter((s) => s === "pending").length,
    open: states.filter((s) => ["missing", "rejected", "expired", "conflict"].includes(s)).length,
  };
}

/** Plain-text display of a stored value (string, list, or object). */
export function factText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map((v) => (v && typeof v === "object" && "name" in v ? String((v as { name: unknown }).name) : factText(v)))
      .filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.text === "string") return o.text;
    return Object.entries(o).filter(([, v]) => v != null && v !== "").map(([k, v]) => `${k}: ${factText(v)}`).join("; ");
  }
  return "";
}
