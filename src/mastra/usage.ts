/**
 * Token accounting for every model call, whatever agent makes it. The
 * model router's models are wrapped once; each generate reports its usage to
 * a sink (the eval report, or the AI usage ledger in the worker). Cost is
 * computed only from prices the owner configured; without them it stays
 * unknown instead of guessed.
 */
import { type LanguageModel, wrapLanguageModel } from "ai";

export interface UsageEvent { model: string; inputTokens: number; outputTokens: number; ms: number }
export type UsageSink = (e: UsageEvent) => void;

const n = (x: unknown): number => typeof x === "number" ? x : (x && typeof x === "object" && typeof (x as { total?: unknown }).total === "number" ? (x as { total: number }).total : 0);

export function trackedModel(model: LanguageModel, modelId: string, sink: UsageSink): LanguageModel {
  if (typeof model === "string") return model;
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]["model"],
    middleware: {
      specificationVersion: "v3",
      wrapGenerate: async ({ doGenerate }) => {
        const t0 = Date.now();
        const r = await doGenerate();
        const u = r.usage as unknown as { inputTokens?: unknown; outputTokens?: unknown } | undefined;
        sink({ model: modelId, inputTokens: n(u?.inputTokens), outputTokens: n(u?.outputTokens), ms: Date.now() - t0 });
        return r;
      },
    },
  }) as LanguageModel;
}

/** USD per million tokens, from env: <PREFIX>_PRICE_IN_USD_PER_MTOK / _OUT_. */
export interface Price { inUsdPerMtok: number; outUsdPerMtok: number }
export function priceFromEnv(env: Record<string, string | undefined>, prefix: string): Price | null {
  const i = Number(env[`${prefix}_PRICE_IN_USD_PER_MTOK`]), o = Number(env[`${prefix}_PRICE_OUT_USD_PER_MTOK`]);
  return Number.isFinite(i) && Number.isFinite(o) && env[`${prefix}_PRICE_IN_USD_PER_MTOK`] && env[`${prefix}_PRICE_OUT_USD_PER_MTOK`] ? { inUsdPerMtok: i, outUsdPerMtok: o } : null;
}
export function costUsd(p: Price | null, inputTokens: number, outputTokens: number): number | null {
  return p ? (inputTokens * p.inUsdPerMtok + outputTokens * p.outUsdPerMtok) / 1e6 : null;
}
