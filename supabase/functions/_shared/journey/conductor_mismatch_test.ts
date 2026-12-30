// A journey bound to something it cannot act on is parked with its reason and
// asks the owner once, and never sends or invoices a quote of another customer.
// Runs the real conductor handlers against the migrated schema on PGlite;
// nothing leaves the process.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { migratedDb, serviceClient } from "../../../tests/pglite_supabase.ts";
import { claimDueJourneys, type ConductorPorts, type JourneyRow, runClaimedJourney } from "./conductor.ts";
import { SimulatedEmailProvider, SimulatedPaymentProvider } from "./providers.ts";

const CO = "9d000000-0000-0000-0000-0000000000a1";
const OWNER = "9d000000-0000-0000-0000-0000000000a2";
const CUST = "9d000000-0000-0000-0000-0000000000c1";
const OTHER = "9d000000-0000-0000-0000-0000000000c2";
const Q_OTHER = "9d000000-0000-0000-0000-0000000000e2";
const Q_OWN = "9d000000-0000-0000-0000-0000000000e1";

Deno.test("binding mismatches block the journey with a reason and one Control Room request", async () => {
  const pg = await migratedDb();
  const db = serviceClient(pg);
  const one = async <T>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0];
  const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: number }>(sql, params)).n);
  // deno-lint-ignore no-explicit-any
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<any> => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
  const h = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const email = new SimulatedEmailProvider(db);
  const ports: ConductorPorts = {
    db, email, payments: new SimulatedPaymentProvider("http://localhost:8080"), appUrl: "http://localhost:8080", worker: "mismatch-test",
    now: () => new Date(), randomToken: () => crypto.randomUUID(), sha256Hex: h,
  };
  const journey = () => one<JourneyRow & { stage: string; blocked_reason: string | null }>(`select * from public.sales_journeys where customer_id = $1`, [CUST]);
  const bind = (quote: string | null, stage: string) =>
    pg.query(`update public.sales_journeys set quote_id = $2, stage = $3 where customer_id = $1`, [CUST, quote, stage]);
  // A tick as journey-tick runs it: the action is due again (as after the owner
  // answered), the worker claims it, runs it and records the outcome.
  const run = async (action: string) => {
    await pg.query(`update public.sales_journeys set next_action = $2, next_action_at = now() - interval '1 second', blocked_reason = null,
      lease_owner = null, lease_until = null, attempts = 0 where customer_id = $1`, [CUST, action]);
    const claimed = (await claimDueJourneys(ports)).find((r) => r.journey.customer_id === CUST);
    assert(claimed, `the journey was claimed for ${action}`);
    return runClaimedJourney(ports, claimed);
  };
  const requests = (reason: string) => count(
    `select count(*) as n from public.control_room_requests where journey_id = (select id from public.sales_journeys where customer_id = $1)
       and status = 'open' and data_basis ->> 'reason' = $2`, [CUST, reason]);
  const mails = () => email.sent.length;

  try {
    await pg.exec(`
      insert into public.companies(id, name) values ('${CO}', 'Conductor mismatch');
      update public.companies set trial_ends_at = now() + interval '30 days' where id = '${CO}';
      insert into auth.users(id, email) values ('${OWNER}', 'conductor-mismatch@test.local');
      update public.profiles set company_id = '${CO}' where user_id = '${OWNER}';
      delete from public.user_roles where user_id = '${OWNER}';
      insert into public.user_roles(user_id, role, company_id) values ('${OWNER}', 'owner', '${CO}');
      insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
        ('${CUST}', '${CO}', 'Kunde Mismatch', 'kunde@mismatch.test', 'customer', 'customer', '${OWNER}'),
        ('${OTHER}', '${CO}', 'Anden Kunde', 'anden@mismatch.test', 'customer', 'customer', '${OWNER}');
      select public.journey_for_customer('${CO}', '${CUST}', 'crm', 'opportunity');`);
    const quote = (id: string, customer: string, total: number) => pg.query(
      `insert into public.quotes(id, company_id, created_by, title, status, customer_id, lines, subtotal, vat_rate, vat_amount, total)
       values ($1, $2, $3, $4, 'draft', $5, $6, $7, 25, $8, $9)`,
      [id, CO, OWNER, `Tilbud ${total}`, customer, JSON.stringify([{ description: "Arbejde", quantity: 1, unit_price: total * 0.8, total: total * 0.8 }]),
        total * 0.8, total * 0.2, total]);
    // Another customer's quote, sent and accepted.
    await quote(Q_OTHER, OTHER, 9000);
    await rpc("ai_send_quote", { _company_id: CO, _quote_id: Q_OTHER, _token_hash: await h("tok-other"), _actor: OWNER });
    assertEquals((await rpc("accept_quote_by_token", { _token_hash: await h("tok-other"), _name: "Anden", _ip_hash: null, _user_agent: null })).status, "accepted");
    const mailsBefore = mails();

    // ── quote.send with no quote: blocked, one request, however often it ticks.
    await bind(null, "quote_draft");
    const noQuote = await run("quote.send");
    assertEquals(noQuote.outcome, "blocked");
    assertEquals(noQuote.blockedReason, "binding_mismatch:no_quote");
    assertEquals((await journey()).blocked_reason, "binding_mismatch:no_quote", "the journey is parked with the reason, not left waiting");
    assertEquals((await run("quote.send")).detail?.request_id, noQuote.detail?.request_id, "a second tick finds the same request");
    assertEquals(await requests("no_quote"), 1);

    // ── quote.send bound (by corruption) to another customer's quote: nothing is sent.
    await bind(Q_OTHER, "quote_draft");
    const foreignSend = await run("quote.send");
    assertEquals(foreignSend.blockedReason, "binding_mismatch:quote_other_customer");
    await run("quote.send");
    assertEquals(await requests("quote_other_customer"), 1);
    assertEquals(mails(), mailsBefore, "no mail to the customer about another customer's quote");
    assertEquals(await count(`select count(*) as n from public.quote_acceptance_links where quote_id = $1 and created_at > now() - interval '1 minute' and pending_delivery`, [Q_OTHER]), 0,
      "no new acceptance link for it either");

    // ── invoice.create bound to another customer's accepted quote: no invoice.
    await bind(Q_OTHER, "accepted");
    const foreignInvoice = await run("invoice.create");
    assertEquals(foreignInvoice.outcome, "blocked");
    assertEquals(foreignInvoice.blockedReason, "binding_mismatch:quote_other_customer");
    await run("invoice.create");
    assertEquals(await count(`select count(*) as n from public.invoices where quote_id = $1`, [Q_OTHER]), 0, "the other customer's quote is not invoiced");
    assertEquals(await count(`select count(*) as n from public.autopilot_actions where company_id = $1 and action_type = 'invoice.create'`, [CO]), 0,
      "the owner is not even asked to approve it");
    const req = await one<{ title: string; why: string; kind: string }>(`select title, why, kind from public.control_room_requests where id = $1`, [foreignInvoice.detail?.request_id]);
    assertEquals(req.kind, "escalation");
    assert(req.why.includes("anden kunde"));

    // ── invoice.create with no accepted quote (the journey's own quote is still a draft).
    await quote(Q_OWN, CUST, 1000);
    await bind(Q_OWN, "accepted");
    const notAccepted = await run("invoice.create");
    assertEquals(notAccepted.blockedReason, "binding_mismatch:quote_draft");
    await run("invoice.create");
    assertEquals(await requests("quote_draft"), 1);
    await bind(null, "accepted");
    assertEquals((await run("invoice.create")).blockedReason, "binding_mismatch:no_quote");

    // ── payment.reconcile with a link made for another invoice: blocked, asked once, nothing registered.
    const inv = (await rpc("ai_invoice_from_quote", { _company_id: CO, _quote_id: Q_OTHER, _actor: OWNER })).invoice_id;
    await pg.query(`insert into public.invoices(company_id, customer_id, invoice_number, amount, status, created_by, quote_id)
      values ($1, $2, 'MISMATCH-1', 1000, 'sent', $3, null)`, [CO, CUST, OWNER]);
    const own = (await one<{ id: string }>(`select id from public.invoices where invoice_number = 'MISMATCH-1'`)).id;
    await pg.query(`update public.sales_journeys set stage = 'payment_pending', invoice_id = $2,
      needs = needs || jsonb_build_object('payment_ref', jsonb_build_object('value', 'sim_cs_x'), 'payment_invoice_id', jsonb_build_object('value', $3::text))
      where customer_id = $1`, [CUST, own, inv]);
    const stale = await run("payment.reconcile");
    assertEquals(stale.outcome, "blocked");
    assertEquals(stale.blockedReason, "binding_mismatch:payment_ref_other_invoice");
    await run("payment.reconcile");
    assertEquals(await requests("payment_ref_other_invoice"), 1);
    assertEquals(await count(`select count(*) as n from public.payments where invoice_id = $1`, [own]), 0);

    // The owner's answer resumes the journey (and the request is closed), as for every request.
    await pg.exec("begin");
    await pg.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true),
      set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`, [OWNER]);
    await pg.query(`select public.decide_control_room_request($1, 'rejected')`, [stale.detail?.request_id]);
    await pg.exec("commit");
    assertEquals(await requests("payment_ref_other_invoice"), 0);
  } finally {
    await pg.close();
  }
});
