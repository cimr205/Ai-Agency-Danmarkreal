/**
 * The offer portal against a local Supabase: an owner publishes, a visitor sees
 * only what was listed, and a request through the edge function reaches that
 * company with a price the server computed.
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes, randomUUID } from "node:crypto";

const URL_ = process.env.API_URL!;
if (!/127\.0\.0\.1|localhost/.test(URL_)) throw new Error("local only");
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const db = createClient(URL_, process.env.SERVICE_ROLE_KEY!, opts);
const owner = createClient(URL_, process.env.ANON_KEY!, opts);
const visitor = createClient(URL_, process.env.ANON_KEY!, opts);
const ORIGIN = "https://www.aiagencydanmark.dk";

function assert(ok: unknown, what: string, detail?: unknown): asserts ok {
  if (!ok) throw new Error(`${what}: ${JSON.stringify(detail)}`);
  console.log(`ok   ${what}`);
}
async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw new Error(JSON.stringify(error));
  return data as NonNullable<T>;
}

const run = randomBytes(3).toString("hex");
const password = `E2e-${randomBytes(9).toString("base64url")}`;
const email = `portal-${run}@e2e.test`;
const user = await must(db.auth.admin.createUser({ email, password, email_confirm: true }));
const company = await must(db.from("companies").insert({ name: `E2E portal ${run}` }).select("id").single());
await must(db.from("profiles").update({ company_id: company.id }).eq("user_id", user.user!.id));
await db.from("user_roles").delete().eq("user_id", user.user!.id);
await must(db.from("user_roles").insert({ user_id: user.user!.id, role: "owner", company_id: company.id }));
await must(owner.auth.signInWithPassword({ email, password }));

const offer = await must(owner.from("tenant_offers").insert({ company_id: company.id, name: `Vinduespudsning ${run}`, status: "approved", unit_price: 40, price_unit: "vindue" }).select("id").single());
const slug = await must(owner.rpc("set_portal_profile", { _display_name: `E2E Vinduer ${run}`, _description: "", _city: "Roskilde",
  _category: "Rengøring", _privacy_url: "", _published: true, _origin: ORIGIN, _contact_email: email,
  _cvr_number: "12345678", _postal_address: "Vej 1, 4000 Roskilde", _privacy_approved: true }));
assert((await must(visitor.rpc("portal_listings", { _slug: slug }))).length === 0, "an approved offer is private until listed");
await must(owner.from("tenant_offers").update({ public_listed: true }).eq("id", offer.id).select("id"));
const listed = await must(visitor.rpc("portal_listings", { _slug: slug }));
assert(listed.length === 1 && Number(listed[0].unit_price_incl_vat) === 50 && !("min_unit_price" in listed[0]), "the visitor sees the listed offer, without internal fields", listed);

const sitemap = await fetch(`${URL_}/functions/v1/portal-sitemap`);
assert(sitemap.status === 200 && (await sitemap.text()).includes(`/da/tilbud/${slug}/${offer.id}`), "the sitemap lists the public offer", sitemap.status);

const send = (expected: number, submission = randomUUID()) => fetch(`${URL_}/functions/v1/inbound-form`, {
  method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" },
  body: JSON.stringify({ portal: { slug, offer_id: offer.id, quantity: 10, expected_total: expected, preferred_time: "fredag" },
    submission_id: submission, fields: { name: "Portal Kunde", email: `kunde-${run}@kunde.test`, utm: { source: "google" } },
    consent: { contact: true }, website: "", elapsed_ms: 9000 }),
});
const stale = await send(1);
assert(stale.status === 409, "a total the server did not compute is refused", stale.status);
const sent = await send(500);
assert(sent.status === 202, "the request is received", await sent.text());
const submission = await must(db.from("inbound_submissions").select("company_id,fields,customer_id").eq("company_id", company.id).eq("status", "accepted").single());
assert(submission.fields.portal.total === 500 && submission.fields.utm.source === "google", "it is stored with the server's price and the traffic source", submission);
const journey = await must(db.from("sales_journeys").select("offer_id").eq("customer_id", submission.customer_id).single());
assert(journey.offer_id === offer.id, "the sales engine knows which offer was asked for", journey);
