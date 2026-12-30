import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePolicyDecision } from "../../supabase/functions/_shared/actionPolicy";

const POLICY = "83000000-0000-0000-0000-0000000000f1";

describe("parsePolicyDecision", () => {
  it("accepts a claimed allow that names its policy and version", () => {
    expect(parsePolicyDecision({ decision: "allow", reason: "policy_allows", claimed: true, policy_id: POLICY, policy_version: 2 }))
      .toEqual({ decision: "allow", reason: "policy_allows", claimed: true, policyId: POLICY, policyVersion: 2 });
  });

  it("never treats an allow without a policy id or version as permission", () => {
    expect(parsePolicyDecision({ decision: "allow", claimed: true, policy_version: 1 }).claimed).toBe(false);
    expect(parsePolicyDecision({ decision: "allow", claimed: true, policy_id: POLICY }).claimed).toBe(false);
    expect(parsePolicyDecision({ decision: "allow", claimed: true, policy_id: "not-a-uuid", policy_version: 1 }).decision)
      .toBe("require_approval");
  });

  it("does not claim when the database evaluated but did not claim", () => {
    const d = parsePolicyDecision({ decision: "allow", claimed: false, policy_id: POLICY, policy_version: 1 });
    expect(d.decision).toBe("allow");
    expect(d.claimed).toBe(false);
  });

  it("keeps the reason for a fallback to approval", () => {
    expect(parsePolicyDecision({ decision: "require_approval", reason: "frequency_limit_reached", claimed: false }))
      .toMatchObject({ decision: "require_approval", reason: "frequency_limit_reached", claimed: false });
  });

  it.each([null, undefined, "allow", 1, [], {}, { decision: "yes" }, { decision: "ALLOW", claimed: true }])(
    "treats an unexpected answer (%j) as needing a human",
    (raw) => {
      const d = parsePolicyDecision(raw);
      expect(d.claimed).toBe(false);
      expect(d.decision).toBe("require_approval");
    },
  );
});

describe("action catalog stays in sync with the action registry", () => {
  const root = resolve(__dirname, "../..");
  const manager = readFileSync(resolve(root, "supabase/functions/ai-operating-manager/index.ts"), "utf8");
  // Every migration that seeds ai_action_catalog counts, in order.
  const migrationDir = resolve(root, "supabase/migrations");
  const migration = readdirSync(migrationDir).filter((f) => f.endsWith(".sql")).sort()
    .map((f) => readFileSync(resolve(migrationDir, f), "utf8"))
    .filter((sql) => sql.includes("insert into public.ai_action_catalog")).join("\n");

  const registryBlock = manager.slice(manager.indexOf("const ACTIONS"), manager.indexOf("const ACTION_ALIASES"));
  const registry = new Map<string, string>();
  for (const m of registryBlock.matchAll(/"([a-z]+(?:\.[a-z_]+)+)": \{[\s\S]*?risk: "(low|medium|high|critical)"/g)) {
    registry.set(m[1], m[2]);
  }
  // Shared definitions (tasks.create) live with their executor in _shared/actions.
  for (const m of registryBlock.matchAll(/"([a-z]+(?:\.[a-z_]+)+)": ([A-Z_]+),/g)) {
    const shared = readdirSync(resolve(root, "supabase/functions/_shared/actions")).filter((f) => f.endsWith(".ts") && !f.endsWith("_test.ts"))
      .map((f) => readFileSync(resolve(root, "supabase/functions/_shared/actions", f), "utf8")).join("\n");
    const def = shared.match(new RegExp(`export const ${m[2]}: ActionDefinition = \\{[\\s\\S]*?name: "${m[1].replace(/\./g, "\\.")}"[\\s\\S]*?risk: "(low|medium|high|critical)"`));
    if (def) registry.set(m[1], def[1]);
  }
  const catalog = new Map<string, { risk: string; autonomy: string }>();
  for (const m of migration.matchAll(/\('([a-z]+(?:\.[a-z_]+)+)',\s*'[a-z]+',\s*'(low|medium|high|critical)',\s*'(grantable|prohibited)'/g)) {
    catalog.set(m[1], { risk: m[2], autonomy: m[3] });
  }

  // Granted like any action, but executed only by the sales journey, which
  // checks Meta's reply window first; the Operating Manager cannot send them.
  const JOURNEY_ONLY = ["social.message"];

  it("lists every registered action with the same risk", () => {
    expect(registry.size).toBeGreaterThan(10);
    expect([...catalog.keys()].filter((k) => !JOURNEY_ONLY.includes(k)).sort()).toEqual([...registry.keys()].sort());
    for (const name of JOURNEY_ONLY) {
      expect(catalog.has(name), name).toBe(true);
      expect(registry.has(name), `${name} must not be executable from the Operating Manager`).toBe(false);
    }
    for (const [name, risk] of registry) expect(catalog.get(name)?.risk, name).toBe(risk);
  });

  it("keeps HR decisions and arbitrary integration tools out of autonomy", () => {
    expect(catalog.get("hr.leave.review")?.autonomy).toBe("prohibited");
    expect(catalog.get("hr.employee.create")?.autonomy).toBe("prohibited");
    expect(catalog.get("integration.tool.execute")?.autonomy).toBe("prohibited");
  });
});
