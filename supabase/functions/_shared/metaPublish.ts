// Creating a campaign with its ad set and ads on Meta. Three rules: nothing is
// ever created switched on, a budget is never invented, and a half-created
// campaign is removed again. No URL imports: the tests load this file directly.

export type GraphSend = (path: string, params?: Record<string, string>, method?: "POST" | "DELETE") => Promise<Record<string, unknown>>;

export interface AdInput {
  name?: string; primary_text?: string; headline?: string; description?: string;
  call_to_action?: string; image_url?: string; link_url?: string;
}

export type PlannedAd = Required<Omit<AdInput, "image_url">> & { image_url?: string };

export interface PublishPlan {
  name: string;
  objective: string;
  budgetLevel: "campaign" | "adset";
  /** Daily budget in the account currency's minor units (øre). */
  dailyBudget: number;
  startTime?: string;
  endTime?: string;
  targeting: Record<string, unknown>;
  ads: PlannedAd[];
}

export class PublishInputError extends Error {}
/** Meta answered and said no, so nothing was created by that call. */
export class MetaRejected extends Error {}
/** Something may exist on Meta that could not be confirmed or removed; never retried by itself. */
export class UncertainPublish extends Error {}

// Currencies Meta counts in whole units; all others in hundredths.
const WHOLE_UNIT = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);
export const minorFactor = (currency: string) => WHOLE_UNIT.has(currency.toUpperCase()) ? 1 : 100;

// Leads need an instant form, sales need a pixel and engagement needs an existing
// post. Until those are set up here, only these two can be created correctly.
const GOALS: Record<string, string> = {
  OUTCOME_TRAFFIC: "LINK_CLICKS",
  OUTCOME_AWARENESS: "REACH",
};

export const MAX_ADS = 5;
const isHttps = (value: unknown): value is string => typeof value === "string" && /^https:\/\/\S+\.\S+/.test(value);
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

/** Turns the request into a plan, or says what is wrong before anything is sent to Meta. */
export function publishPlan(body: Record<string, unknown>, currency: string | null): PublishPlan {
  const name = text(body.campaign_name);
  if (!name) throw new PublishInputError("Giv kampagnen et navn.");
  const objective = text(body.objective) || "OUTCOME_TRAFFIC";
  if (!GOALS[objective]) throw new PublishInputError("Dette kampagnemål kan endnu ikke oprettes her.");
  if (!currency) throw new PublishInputError("Annoncekontoens valuta er ukendt. Synkronisér Meta Ads først.");
  const budgetLevel = body.budget_level === "campaign" ? "campaign" : "adset";
  // In the account's own currency, as the user typed it.
  const amount = body.budget_amount;
  const dailyBudget = typeof amount === "number" && Number.isFinite(amount) ? Math.round(amount * minorFactor(currency)) : 0;
  if (dailyBudget <= 0) {
    throw new PublishInputError("Angiv et dagsbudget større end 0.");
  }

  const raw = Array.isArray(body.ad_variants) && body.ad_variants.length ? body.ad_variants : [body.ad_creative ?? {}];
  if (raw.length > MAX_ADS) throw new PublishInputError(`Højst ${MAX_ADS} annoncer ad gangen.`);
  const ads = (raw as AdInput[]).map((ad, i) => {
    if (!isHttps(ad.link_url)) throw new PublishInputError("Hver annonce skal have et link, der starter med https://.");
    if (!text(ad.primary_text)) throw new PublishInputError("Hver annonce skal have en tekst.");
    // A blob: or data: address only exists in the browser; Meta cannot fetch it.
    if (ad.image_url && !isHttps(ad.image_url)) throw new PublishInputError("Billedet skal ligge på en https-adresse.");
    return {
      name: text(ad.name) || `${i + 1}`,
      primary_text: text(ad.primary_text),
      headline: text(ad.headline) || name,
      description: text(ad.description),
      call_to_action: text(ad.call_to_action) || "LEARN_MORE",
      link_url: ad.link_url,
      image_url: ad.image_url || undefined,
    };
  });

  const targeting = { ...(body.targeting as Record<string, unknown> | undefined ?? { geo_locations: { countries: ["DK"] }, age_min: 18, age_max: 65 }) };
  // Meta needs interest ids; free text is refused by Meta after the campaign exists.
  if (Array.isArray(targeting.interests) && targeting.interests.some((i) => typeof i === "string")) {
    throw new PublishInputError("Interesser kan ikke sendes som fri tekst.");
  }

  return {
    name, objective, budgetLevel, dailyBudget, targeting, ads,
    startTime: text(body.start_time) || undefined,
    endTime: text(body.end_time) || undefined,
  };
}

export interface Published { campaign_id: string; ad_set_id: string; creative_ids: string[]; ad_ids: string[]; status: "PAUSED" }

const id = (body: Record<string, unknown>) => {
  if (typeof body.id !== "string" || !body.id) throw new Error("Meta returned no id");
  return body.id;
};

export async function publishCampaign(send: GraphSend, accountId: string, pageId: string, plan: PublishPlan): Promise<Published> {
  const account = `act_${accountId.replace(/^act_/, "")}`;
  const check = "Tjek Meta Ads Manager, før du prøver igen.";
  let campaignId: string;
  try {
    campaignId = id(await send(`${account}/campaigns`, {
    name: plan.name,
    objective: plan.objective,
    status: "PAUSED",
    special_ad_categories: "[]",
    ...(plan.budgetLevel === "campaign"
      ? { daily_budget: String(plan.dailyBudget) }
      : { is_adset_budget_sharing_enabled: "false" }),
    }));
  } catch (cause) {
    if (cause instanceof MetaRejected) throw cause;
    // No answer: the campaign may or may not exist.
    throw new UncertainPublish(`Meta svarede ikke. Kampagnen kan være oprettet på pause. ${check}`);
  }

  const creativeIds: string[] = [];
  try {
    const adSetId = id(await send(`${account}/adsets`, {
      name: `${plan.name} – Ad Set`,
      campaign_id: campaignId,
      billing_event: "IMPRESSIONS",
      optimization_goal: GOALS[plan.objective],
      status: "PAUSED",
      targeting: JSON.stringify(plan.targeting),
      ...(plan.budgetLevel === "adset" ? { daily_budget: String(plan.dailyBudget) } : {}),
      ...(plan.objective === "OUTCOME_LEADS" ? { promoted_object: JSON.stringify({ page_id: pageId }) } : {}),
      ...(plan.startTime ? { start_time: plan.startTime } : {}),
      ...(plan.endTime ? { end_time: plan.endTime } : {}),
    }));

    const adIds: string[] = [];
    for (const ad of plan.ads) {
      const label = plan.ads.length > 1 ? `${plan.name} – ${ad.name}` : plan.name;
      const creativeId = id(await send(`${account}/adcreatives`, {
        name: `${label} – Creative`,
        object_story_spec: JSON.stringify({
          page_id: pageId,
          link_data: {
            message: ad.primary_text,
            link: ad.link_url,
            name: ad.headline,
            description: ad.description,
            call_to_action: { type: ad.call_to_action, value: { link: ad.link_url } },
            ...(ad.image_url ? { picture: ad.image_url } : {}),
          },
        }),
      }));
      creativeIds.push(creativeId);
      adIds.push(id(await send(`${account}/ads`, {
        name: `${label} – Ad`,
        adset_id: adSetId,
        creative: JSON.stringify({ creative_id: creativeId }),
        status: "PAUSED",
      })));
    }
    return { campaign_id: campaignId, ad_set_id: adSetId, creative_ids: creativeIds, ad_ids: adIds, status: "PAUSED" };
  } catch (cause) {
    // Deleting the campaign also removes its ad sets and ads, so a retry starts clean.
    const gone = async (objectId: string) => {
      try {
        return (await send(objectId, undefined, "DELETE")).success === true;
      } catch {
        return false;
      }
    };
    const removed = await gone(campaignId);
    // Creatives are not part of the campaign; a left-over one costs nothing.
    for (const creativeId of creativeIds) await gone(creativeId);
    if (!removed) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new UncertainPublish(`${reason} Kampagnen ${campaignId} blev oprettet på pause og kunne ikke slettes igen. ${check}`);
    }
    throw cause;
  }
}

/** The same request always gives the same text, whatever order its keys are in. */
export function stableText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableText).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : 1)
      .map(([k, v]) => `${JSON.stringify(k)}:${stableText(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The one the user chose, or the only one there is. Never a guess between several. */
export function chooseOne<T>(rows: T[], idOf: (row: T) => string, wanted: unknown, missing: string, choose: string): T {
  if (typeof wanted === "string" && wanted) {
    const found = rows.find((row) => idOf(row) === wanted);
    if (!found) throw new PublishInputError(missing);
    return found;
  }
  if (rows.length === 1) return rows[0];
  throw new PublishInputError(rows.length ? choose : missing);
}
