import { decryptMetaToken } from "../metaToken.ts";
import type { Candidate, Change, Store } from "./engine.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

function must<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

const HOUR = 3_600_000;
const CHANGE = "id,company_id,meta_campaign_id,kind,old_budget,new_budget";

export function createStore(db: Db, sync: (companyId: string) => Promise<void>, log: (m: string) => void): Store {
  const enabled = async () =>
    must<Array<{ company_id: string; max_step: number }>>(
      await db.from("meta_strategy_settings").select("company_id,max_step").eq("enabled", true),
    );

  return {
    async refresh() {
      for (const { company_id } of await enabled()) {
        const c = must<{ full_sync_at: string | null; status: string } | null>(
          await db.from("meta_connections").select("full_sync_at,status").eq("company_id", company_id).maybeSingle(),
        );
        if (c?.status !== "connected") continue;
        if (c.full_sync_at && Date.now() - Date.parse(c.full_sync_at) < 6 * HOUR) continue;
        try {
          await sync(company_id);
        } catch (e) {
          log(`sync ${company_id}: ${e instanceof Error ? e.message : "error"}`);
        }
      }
    },

    async candidates() {
      const out: Candidate[] = [];
      for (const { company_id, max_step } of await enabled()) {
        const c = must<{ full_sync_at: string | null; sync_status: string } | null>(
          await db.from("meta_connections").select("full_sync_at,sync_status").eq("company_id", company_id).maybeSingle(),
        );
        if (c?.sync_status !== "completed" || !c.full_sync_at || Date.now() - Date.parse(c.full_sync_at) > 26 * HOUR) continue;
        const configs = must<Array<Record<string, any>>>( // eslint-disable-line @typescript-eslint/no-explicit-any
          await db.from("meta_strategy_configs").select("*").eq("company_id", company_id),
        );
        for (const cfg of configs) {
          if (!cfg.strategies.length) continue;
          const campaign = must<{ daily_budget: number | null; status: string | null; effective_status: string | null } | null>(
            await db.from("meta_campaigns").select("daily_budget,status,effective_status")
              .eq("company_id", company_id).eq("meta_campaign_id", cfg.meta_campaign_id).maybeSingle(),
          );
          const state = (campaign?.effective_status ?? campaign?.status ?? "").toUpperCase();
          if (!campaign?.daily_budget || state !== "ACTIVE") continue;
          const since = new Date(Date.now() - 30 * 24 * HOUR).toISOString().slice(0, 10);
          // one row per ad and day: read them all, or judge nothing
          const rows: Candidate["rows"] = [];
          for (let at = 0;; at += 1000) {
            const page = must<Candidate["rows"]>(
              await db.from("meta_daily_insights").select("insight_date,spend,actions")
                .eq("company_id", company_id).eq("level", "ad").eq("campaign_id", cfg.meta_campaign_id)
                .gte("insight_date", since).order("id").range(at, at + 999),
            );
            rows.push(...page);
            if (page.length < 1000) break;
          }
          const leads = must<Array<{ created_at: string }>>(
            await db.from("customers").select("created_at").eq("company_id", company_id)
              .eq("attribution->>meta_campaign_id", cfg.meta_campaign_id).gte("created_at", `${since}T00:00:00Z`)
              .order("created_at", { ascending: false }).limit(100),
          );
          const seen = must<Array<{ insight_date: string }>>(
            await db.from("meta_daily_insights").select("insight_date").eq("company_id", company_id).eq("level", "ad")
              .contains("actions", JSON.stringify([{ action_type: cfg.result_action }]))
              .order("insight_date", { ascending: false }).limit(1),
          );
          out.push({
            company_id, config_id: cfg.id, meta_campaign_id: cfg.meta_campaign_id, strategies: cfg.strategies,
            resultAction: cfg.result_action, targetCpa: Number(cfg.target_cpa), trackingConfirmed: cfg.tracking_confirmed,
            dailyBudget: Number(campaign.daily_budget), maxStep: Number(max_step), rulesVersion: cfg.version, rows,
            leadDays: leads.map((l) => l.created_at.slice(0, 10)), eventDays: seen.map((s) => s.insight_date),
          });
        }
      }
      return out;
    },

    async propose(c, p) {
      const { error } = await db.from("meta_strategy_actions").upsert({
        company_id: c.company_id, config_id: c.config_id, meta_campaign_id: c.meta_campaign_id, strategy: p.strategy,
        kind: p.kind, old_budget: c.dailyBudget, new_budget: p.newBudget, metrics: p.metrics, window_end: p.windowEnd, rules_version: c.rulesVersion,
      }, { onConflict: "company_id,meta_campaign_id,window_end", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    },

    async claim(limit) {
      return must<Change[]>(await db.rpc("meta_strategy_claim", { p_limit: limit }));
    },

    async unknown(limit) {
      // also what a crashed run left half sent
      const stuck = new Date(Date.now() - 5 * 60_000).toISOString();
      return must<Change[]>(
        await db.from("meta_strategy_actions").select(CHANGE)
          .or(`status.eq.unknown,and(status.eq.sending,sent_at.lt.${stuck})`).order("updated_at").limit(limit),
      );
    },

    async token(companyId) {
      const c = must<{ access_token_ciphertext: string | null; token_iv: string | null } | null>(
        await db.from("meta_connections").select("access_token_ciphertext,token_iv").eq("company_id", companyId)
          .eq("status", "connected").maybeSingle(),
      );
      if (!c?.access_token_ciphertext || !c.token_iv) return null;
      return await decryptMetaToken(c.access_token_ciphertext, c.token_iv);
    },

    async maySend(change) {
      return must<boolean>(await db.rpc("meta_strategy_may_send", { p_id: change.id })) === true;
    },

    async finish(change, status, note) {
      must(await db.rpc("meta_strategy_finish", { p_id: change.id, p_status: status, p_note: note }));
    },
  };
}
