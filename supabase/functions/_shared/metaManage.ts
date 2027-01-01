// Reading and changing campaigns, ad sets and ads straight on Meta, so the
// numbers and states shown are Meta's own. Anything that can start spending or
// change what is spent needs the caller's explicit confirmation. Every object
// is checked against the workspace's ad account before it is touched.
// No URL imports: the tests load this file directly.

import { minorFactor } from "./metaPublish.ts";

export type Graph = (path: string, method?: "GET" | "POST" | "DELETE", params?: Record<string, string>) => Promise<Record<string, unknown>>;

export class ManageInputError extends Error {}

export const LEVELS = ["campaign", "adset", "ad"] as const;
export type Level = typeof LEVELS[number];

export const DATE_PRESETS = ["today", "yesterday", "last_7d", "last_14d", "last_30d", "last_90d", "this_month", "last_month", "maximum"] as const;
export const BREAKDOWNS = ["age", "gender", "country", "publisher_platform", "platform_position", "impression_device"] as const;
export const PREVIEW_FORMATS = ["DESKTOP_FEED_STANDARD", "MOBILE_FEED_STANDARD", "INSTAGRAM_STANDARD", "INSTAGRAM_STORY"] as const;

const FIELDS: Record<Level, string> = {
  campaign: "id,name,status,effective_status,objective,daily_budget,lifetime_budget",
  adset: "id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget,optimization_goal,end_time",
  ad: "id,name,status,effective_status,campaign_id,adset_id,creative{thumbnail_url}",
};
const METRICS = "spend,impressions,reach,clicks,ctr,cpc,cpm,frequency,actions";

const oneOf = <T extends string>(list: readonly T[], value: unknown, what: string): T => {
  if (!list.includes(value as T)) throw new ManageInputError(`Unknown ${what}`);
  return value as T;
};
const account = (accountId: string) => `act_${accountId.replace(/^act_/, "")}`;
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

async function all(graph: Graph, path: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let after = "";
  for (let i = 0; i < 20; i++) {
    const body = await graph(`${path}&limit=200${after}`);
    rows.push(...((body.data ?? []) as Record<string, unknown>[]));
    const paging = body.paging as { next?: string; cursors?: { after?: string } } | undefined;
    if (!paging?.next || !paging.cursors?.after) return rows;
    after = `&after=${encodeURIComponent(paging.cursors.after)}`;
  }
  // Half a list would read as if the rest did not exist.
  throw new Error("Meta returned more pages than can be shown");
}

const num = (value: unknown) => Number(value ?? 0) || 0;

/** Meta lists actions by type; only the ones named here are reported, never summed across types. */
export function results(actions: unknown) {
  const list = Array.isArray(actions) ? actions as Array<{ action_type?: string; value?: unknown }> : [];
  const value = (type: string) => num(list.find((a) => a.action_type === type)?.value);
  return { leads: value("lead"), purchases: value("purchase"), linkClicks: value("link_click") };
}

const metrics = (row: Record<string, unknown> | undefined) => ({
  spend: num(row?.spend), impressions: num(row?.impressions), reach: num(row?.reach), clicks: num(row?.clicks),
  ctr: num(row?.ctr), cpc: num(row?.cpc), cpm: num(row?.cpm), frequency: num(row?.frequency),
  ...results(row?.actions),
});

export async function listObjects(graph: Graph, accountId: string, currency: string | null, levelInput: unknown, presetInput: unknown) {
  const level = oneOf(LEVELS, levelInput, "level");
  const preset = oneOf(DATE_PRESETS, presetInput, "date range");
  const factor = minorFactor(currency ?? "");
  const [objects, insights] = await Promise.all([
    all(graph, `${account(accountId)}/${level === "adset" ? "adsets" : `${level}s`}?${query({ fields: FIELDS[level] })}`),
    all(graph, `${account(accountId)}/insights?${query({ level, date_preset: preset, fields: `${level}_id,${METRICS}` })}`),
  ]);
  const byId = new Map(insights.map((row) => [String(row[`${level}_id`]), row]));
  const amount = (value: unknown) => value == null || value === "0" ? null : num(value) / factor;
  return objects.map((o) => ({
    id: String(o.id),
    name: String(o.name ?? ""),
    status: String(o.status ?? ""),
    effectiveStatus: String(o.effective_status ?? o.status ?? ""),
    campaignId: level === "campaign" ? String(o.id) : String(o.campaign_id ?? ""),
    adSetId: level === "adset" ? String(o.id) : o.adset_id ? String(o.adset_id) : null,
    objective: o.objective ? String(o.objective) : null,
    dailyBudget: amount(o.daily_budget),
    lifetimeBudget: amount(o.lifetime_budget),
    endTime: o.end_time ? String(o.end_time) : null,
    thumbnailUrl: (o.creative as { thumbnail_url?: string } | undefined)?.thumbnail_url ?? null,
    ...metrics(byId.get(String(o.id))),
  }));
}

export async function breakdownReport(graph: Graph, accountId: string, breakdownInput: unknown, presetInput: unknown) {
  const breakdown = oneOf(BREAKDOWNS, breakdownInput, "breakdown");
  const preset = oneOf(DATE_PRESETS, presetInput, "date range");
  // Meta only reports the platform position together with its platform.
  const breakdowns = breakdown === "platform_position" ? "publisher_platform,platform_position" : breakdown;
  const rows = await all(graph, `${account(accountId)}/insights?${query({ level: "account", date_preset: preset, breakdowns, fields: METRICS })}`);
  return rows.map((row) => ({
    segment: breakdowns.split(",").map((key) => String(row[key] ?? "—")).join(" · "),
    ...metrics(row),
  }));
}

/** One row per day plus Meta's own total for the period; reach cannot be summed from days. */
export async function dailyInsights(graph: Graph, accountId: string, presetInput: unknown) {
  const preset = oneOf(DATE_PRESETS, presetInput, "date range");
  const path = (extra: Record<string, string>) =>
    `${account(accountId)}/insights?${query({ level: "account", date_preset: preset, fields: METRICS, ...extra })}`;
  const [days, total] = await Promise.all([all(graph, path({ time_increment: "1" })), all(graph, path({}))]);
  return { days: days.map((row) => ({ date: String(row.date_start ?? ""), ...metrics(row) })), total: metrics(total[0]) };
}

export async function owned(graph: Graph, accountId: string, objectId: unknown): Promise<string> {
  if (typeof objectId !== "string" || !/^\d{1,30}$/.test(objectId)) throw new ManageInputError("Unknown object");
  const found = await graph(`${objectId}?fields=account_id`);
  if (String(found.account_id ?? "") !== accountId.replace(/^act_/, "")) throw new ManageInputError("Unknown object");
  return objectId;
}

export interface Change { status?: unknown; name?: unknown; dailyBudget?: unknown; endTime?: unknown; confirmed?: unknown }

export async function updateObject(graph: Graph, accountId: string, currency: string | null, objectId: unknown, change: Change) {
  const params: Record<string, string> = {};
  if (change.status !== undefined) params.status = oneOf(["ACTIVE", "PAUSED"] as const, change.status, "status");
  if (change.name !== undefined) {
    const name = typeof change.name === "string" ? change.name.trim() : "";
    if (!name || name.length > 400) throw new ManageInputError("A name is required");
    params.name = name;
  }
  if (change.dailyBudget !== undefined) {
    const budget = change.dailyBudget;
    if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) throw new ManageInputError("The daily budget must be above 0");
    params.daily_budget = String(Math.round(budget * minorFactor(currency ?? "")));
  }
  if (change.endTime !== undefined) {
    const end = typeof change.endTime === "string" ? Date.parse(change.endTime) : NaN;
    if (!(end > Date.now())) throw new ManageInputError("The end date must be in the future");
    params.end_time = new Date(end).toISOString();
  }
  if (!Object.keys(params).length) throw new ManageInputError("Nothing to change");
  const spends = params.status === "ACTIVE" || params.daily_budget !== undefined || params.end_time !== undefined;
  if (spends && change.confirmed !== true) throw new ManageInputError("This changes what is spent and must be confirmed");
  const id = await owned(graph, accountId, objectId);
  await graph(id, "POST", params);
  return { id, changed: params };
}

/** A copy is always paused. */
export async function copyObject(graph: Graph, accountId: string, levelInput: unknown, objectId: unknown) {
  const level = oneOf(LEVELS, levelInput, "level");
  const id = await owned(graph, accountId, objectId);
  const body = await graph(`${id}/copies`, "POST", { status_option: "PAUSED", ...(level === "ad" ? {} : { deep_copy: "true" }) });
  return { copiedId: String(body.copied_campaign_id ?? body.copied_adset_id ?? body.copied_ad_id ?? "") };
}

export async function deleteObject(graph: Graph, accountId: string, objectId: unknown, confirmed: unknown) {
  if (confirmed !== true) throw new ManageInputError("Deleting must be confirmed");
  const id = await owned(graph, accountId, objectId);
  await graph(id, "DELETE");
  return { id };
}

/** Meta answers with an iframe tag; only its Facebook address is passed on. */
export async function previewAd(graph: Graph, accountId: string, adId: unknown, formatInput: unknown) {
  const format = oneOf(PREVIEW_FORMATS, formatInput, "preview format");
  const id = await owned(graph, accountId, adId);
  const body = await graph(`${id}/previews?ad_format=${format}`);
  const html = String((body.data as Array<{ body?: string }> | undefined)?.[0]?.body ?? "");
  const src = /src="([^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, "&");
  if (!src?.startsWith("https://www.facebook.com/")) return { url: null };
  return { url: src };
}
