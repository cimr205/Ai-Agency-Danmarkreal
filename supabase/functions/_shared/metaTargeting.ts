// Who an ad set reaches and where it is shown. Meta's targeting object holds far
// more than is edited here, so the current one is read and only the fields the
// user changed are replaced; everything else goes back as it was.
// No URL imports: the tests load this file directly.

import { type Graph, ManageInputError, owned } from "./metaManage.ts";

export const PLATFORMS = ["facebook", "instagram", "audience_network", "messenger"] as const;

type Item = { id: string; name?: string };
type Targeting = Record<string, unknown> & {
  age_min?: number; age_max?: number; genders?: number[];
  geo_locations?: Record<string, unknown> & { countries?: string[] };
  flexible_spec?: Array<Record<string, unknown>>; interests?: Item[];
  custom_audiences?: Item[]; excluded_custom_audiences?: Item[];
  publisher_platforms?: string[];
};

export interface TargetingChange {
  ageMin?: unknown; ageMax?: unknown; genders?: unknown; countries?: unknown;
  interests?: unknown; audiences?: unknown; excludedAudiences?: unknown; platforms?: unknown;
}

const read = async (graph: Graph, id: string) =>
  ((await graph(`${id}?fields=targeting`)).targeting ?? {}) as Targeting;

/** Interests can only be replaced safely when Meta holds them in one place. */
const complexInterests = (t: Targeting) => (t.flexible_spec?.length ?? 0) > 1;
const items = (list: unknown) => (Array.isArray(list) ? list as Item[] : []).map((i) => ({ id: String(i.id), name: String(i.name ?? i.id) }));

export function describe(t: Targeting) {
  return {
    ageMin: t.age_min ?? 18,
    ageMax: t.age_max ?? 65,
    genders: t.genders ?? [],
    countries: t.geo_locations?.countries ?? [],
    otherLocations: Object.keys(t.geo_locations ?? {}).some((k) => k !== "countries" && k !== "location_types"),
    interests: items(t.flexible_spec?.[0]?.interests ?? t.interests),
    complexInterests: complexInterests(t),
    audiences: items(t.custom_audiences),
    excludedAudiences: items(t.excluded_custom_audiences),
    platforms: t.publisher_platforms ?? [],
  };
}

const list = (value: unknown, what: string, valid: (v: unknown) => boolean, max: number) => {
  if (!Array.isArray(value) || value.length > max || !value.every(valid)) throw new ManageInputError(`Invalid ${what}`);
  return value;
};
const item = (v: unknown) => !!v && typeof v === "object" && /^\d{1,30}$/.test(String((v as Item).id));
const age = (value: unknown) => {
  if (!Number.isInteger(value) || (value as number) < 13 || (value as number) > 65) throw new ManageInputError("Age must be between 13 and 65");
  return value as number;
};

export function merge(current: Targeting, change: TargetingChange): Targeting {
  const next: Targeting = { ...current };
  if (change.ageMin !== undefined) next.age_min = age(change.ageMin);
  if (change.ageMax !== undefined) next.age_max = age(change.ageMax);
  if ((next.age_min ?? 13) > (next.age_max ?? 65)) throw new ManageInputError("The lowest age is above the highest");
  if (change.genders !== undefined) {
    const genders = list(change.genders, "gender", (v) => v === 1 || v === 2, 2) as number[];
    if (genders.length === 1) next.genders = genders;
    else delete next.genders;
  }
  if (change.countries !== undefined) {
    const countries = list(change.countries, "country code", (v) => typeof v === "string" && /^[A-Z]{2}$/.test(v), 50) as string[];
    const geo: Record<string, unknown> & { countries?: string[] } = { ...current.geo_locations };
    if (countries.length) geo.countries = countries;
    else delete geo.countries;
    if (!Object.keys(geo).some((k) => k !== "location_types")) throw new ManageInputError("Choose at least one country");
    next.geo_locations = geo;
  }
  if (change.interests !== undefined) {
    if (complexInterests(current)) throw new ManageInputError("This ad set has several interest groups; change them in Meta Ads Manager");
    const interests = items(list(change.interests, "interest", item, 100));
    const group: Record<string, unknown> = { ...current.flexible_spec?.[0] };
    if (interests.length) group.interests = interests;
    else delete group.interests;
    delete next.interests;
    if (Object.keys(group).length) next.flexible_spec = [group];
    else delete next.flexible_spec;
  }
  for (const [key, field] of [["audiences", "custom_audiences"], ["excludedAudiences", "excluded_custom_audiences"]] as const) {
    if (change[key] === undefined) continue;
    const chosen = items(list(change[key], "audience", item, 100)).map(({ id }) => ({ id }));
    if (chosen.length) next[field] = chosen;
    else delete next[field];
  }
  if (change.platforms !== undefined) {
    const platforms = list(change.platforms, "placement", (v) => PLATFORMS.includes(v as typeof PLATFORMS[number]), PLATFORMS.length) as string[];
    if (platforms.length) next.publisher_platforms = platforms;
    else delete next.publisher_platforms;
    // Positions belong to a platform; none may stay behind for a platform that was removed.
    for (const platform of PLATFORMS) {
      if (platforms.includes(platform)) continue;
      delete next[`${platform}_positions`];
    }
    if (!platforms.length) delete next.device_platforms;
  }
  return next;
}

export async function getTargeting(graph: Graph, accountId: string, adSetId: unknown) {
  return describe(await read(graph, await owned(graph, accountId, adSetId)));
}

/** Changes who the budget is spent on, so it must be confirmed. */
export async function updateTargeting(graph: Graph, accountId: string, adSetId: unknown, change: TargetingChange, confirmed: unknown) {
  if (confirmed !== true) throw new ManageInputError("This changes what is spent and must be confirmed");
  if (!Object.values(change).some((v) => v !== undefined)) throw new ManageInputError("Nothing to change");
  const id = await owned(graph, accountId, adSetId);
  const targeting = merge(await read(graph, id), change);
  await graph(id, "POST", { targeting: JSON.stringify(targeting) });
  return { id, changed: change };
}

export async function searchInterests(graph: Graph, q: unknown) {
  const text = typeof q === "string" ? q.trim().slice(0, 100) : "";
  if (text.length < 2) return [];
  const body = await graph(`search?${new URLSearchParams({ type: "adinterest", q: text, limit: "20" })}`);
  return items(body.data);
}

export async function listAudiences(graph: Graph, accountId: string) {
  const body = await graph(`act_${accountId.replace(/^act_/, "")}/customaudiences?fields=id,name&limit=200`);
  return items(body.data);
}
