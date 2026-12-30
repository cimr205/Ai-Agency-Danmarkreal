// The conductor invoices and collects exactly the quote its journey sold
// (20261231020000). Runs the real conductor handlers against the migrated schema
// on PGlite, with the simulated payment provider; nothing leaves the process.
// Run: deno test --no-lock --node-modules-dir=none --allow-read --allow-env supabase/functions/_shared/journey/conductor_binding_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { migratedDb, serviceClient } from "../../../tests/pglite_supabase.ts";
import { type ConductorPorts, executeClaimedJourney, type JourneyRow } from "./conductor.ts";
import { SimulatedEmailProvider, SimulatedPaymentProvider } from "./providers.ts";

const CO = "9c000000-0000-0000-0000-0000000000a1";
const OWNER = "9c000000-0000-0000-0000-0000000000a2";
const CUST = "9c000000-0000-0000-0000-0000000000c1";
const Q_JOURNEY = "9c000000-0000-0000-0000-0000000000e1";
const Q_MANUAL = "9c000000-0000-0000-0000-0000000000e2";

Deno.test("invoice.create uses the journey's quote; unrelated invoices and unverified payment refs do not advance it", async () => {
  const pg = await migratedDb();
  const db = serviceClient(pg);
  const one = async <T>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0];
  // deno-lint-ignore no-explicit-any
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<any> => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
  const h = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const payments = new SimulatedPaymentProvider("http://localhost:8080");
  const ports: ConductorPorts = {
    db, email: new SimulatedEmailProvider(db), payments, appUrl: "http://localhost:8080", worker: "binding-test",
    now: () => new Date(), randomToken: () => crypto.randomUUID(), sha256Hex: h,
  };
  const journey = () => one<JourneyRow & { stage: string }>(`select * from public.sales_journeys where customer_id = $1`, [CUST]);
  const run = async (action: string) => {
    await pg.query(`update public.sales_journeys set next_action = $2, next_action_at = now(), blocked_reason = null where customer_id = $1`, [CUST, action]);
    return executeClaimedJourney(ports, { run_id: crypto.randomUUID(), journey: await journey() });
  };
  const asOwner = async (sql: string, params: unknown[] = []) => {
    await pg.exec("begin");
    await pg.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true),
      set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`, [OWNER]);
    const r = await pg.query(sql, params);
    await pg.exec("commit");
    return r.rows[0];
  };

  try {
    await pg.exec(`
      insert into public.companies(id, name) values ('${CO}', 'Conductor binding');
      update public.companies set trial_ends_at = now() + interval '30 days' where id = '${CO}';
      insert into auth.users(id, email) values ('${OWNER}', 'conductor-binding@test.local');
      update public.profiles set company_id = '${CO}' where user_id = '${OWNER}';
      delete from public.user_roles where user_id = '${OWNER}';
      insert into public.user_roles(user_id, role, company_id) values ('${OWNER}', 'owner', '${CO}');
      insert into public.customers(id, company_id, name, email, record_type, status, created_by)
        values ('${CUST}', '${CO}', 'Kunde Binding', 'kunde@binding.test', 'customer', 'customer', '${OWNER}');
      select public.journey_for_customer('${CO}', '${CUST}', 'crm', 'opportunity');
      update public.sales_journeys set stage = 'opportunity' where customer_id = '${CUST}';`);
    const quote = (id: string, total: number) => pg.query(
      `insert into public.quotes(id, company_id, created_by, title, status, customer_id, lines, subtotal, vat_rate, vat_amount, total)
       values ($1, $2, $3, $4, 'draft', $5, $6, $7, 25, $8, $9)`,
      [id, CO, OWNER, `Tilbud ${total}`, CUST, JSON.stringify([{ description: "Arbejde", quantity: 1, unit_price: total * 0.8, total: total * 0.8 }]),
        total * 0.8, total * 0.2, total]);
    const sendAndAccept = async (id: string, token: string) => {
      await rpc("ai_send_quote", { _company_id: CO, _quote_id: id, _token_hash: await h(token), _actor: OWNER });
      return (await rpc("accept_quote_by_token", { _token_hash: await h(token), _name: "Kunde Binding", _ip_hash: null, _user_agent: null })).status;
    };

    // The journey's quote, accepted; then a larger manual quote, accepted later.
    await quote(Q_JOURNEY, 1000);
    assertEquals(await sendAndAccept(Q_JOURNEY, "tok-journey"), "accepted");
    await quote(Q_MANUAL, 5000);
    assertEquals(await sendAndAccept(Q_MANUAL, "tok-manual"), "accepted");
    const latest = await one<{ id: string }>(`select id from public.quotes where customer_id = $1 and status = 'accepted' order by accepted_at desc limit 1`, [CUST]);
    assertEquals(latest.id, Q_MANUAL, "the manual quote is the latest accepted one");
    assertEquals((await journey()).quote_id, Q_JOURNEY);
    assertEquals((await journey()).stage, "accepted");

    // Without a permission the owner is asked, and asked about the journey's quote.
    const asked = await run("invoice.create");
    assertEquals(asked.outcome, "blocked");
    assertEquals(asked.blockedReason, "awaiting_owner");
    const action = await one<{ execution_payload: Record<string, unknown> }>(
      `select execution_payload from public.autopilot_actions where id = $1`, [asked.detail?.action_id]);
    assertEquals(action.execution_payload.quote_id, Q_JOURNEY);
    assertEquals(Number(action.execution_payload.amount), 1000);
    await asOwner(`select public.decide_control_room_request($1, 'approved_once')`, [asked.detail?.request_id]);

    // Approved: the invoice is made from exactly that quote.
    const made = await run("invoice.create");
    assertEquals(made.outcome, "done", JSON.stringify(made));
    const invoiceId = String(made.detail?.invoice_id);
    const inv = await one<{ quote_id: string; amount: string; currency: string }>(`select quote_id, amount, currency from public.invoices where id = $1`, [invoiceId]);
    assertEquals(inv.quote_id, Q_JOURNEY);
    assertEquals(Number(inv.amount), 1000);
    assertEquals(inv.currency, "DKK");
    assertEquals((await journey()).invoice_id, invoiceId);
    assertEquals((await journey()).stage, "invoiced");

    // A replay neither asks again nor makes a second invoice; the database replay returns the same one.
    const replay = await run("invoice.create");
    assertEquals(replay.outcome, "done");
    assertEquals(replay.detail?.replay, true);
    assertEquals((await rpc("ai_invoice_from_quote", { _company_id: CO, _quote_id: Q_JOURNEY, _actor: OWNER })).invoice_id, invoiceId);
    assertEquals(Number((await one<{ n: number }>(`select count(*) as n from public.invoices where customer_id = $1 and quote_id = $2`, [CUST, Q_JOURNEY])).n), 1);

    // The manual quote's invoice, paid in full, does not move the journey.
    const other = (await rpc("ai_invoice_from_quote", { _company_id: CO, _quote_id: Q_MANUAL, _actor: OWNER })).invoice_id;
    await rpc("register_invoice_payment_service", { p_company_id: CO, p_invoice_id: other, p_amount: 5000, p_payment_method: "card",
      p_paid_at: new Date().toISOString(), p_idempotency_key: "pi_other", p_external_reference: "pi_other" });
    assertEquals((await one<{ status: string }>(`select status::text from public.invoices where id = $1`, [other])).status, "paid");
    assertEquals((await journey()).invoice_id, invoiceId);
    assertEquals((await journey()).stage, "invoiced");

    // A payment ref written before links named their invoice: paid at the provider,
    // but it cannot be verified against the journey's invoice. Recorded, not registered.
    await pg.query(`update public.sales_journeys set stage = 'payment_pending',
      needs = needs || jsonb_build_object('payment_ref', jsonb_build_object('value', 'sim_cs_legacy'), 'payment_amount', jsonb_build_object('value', 1000))
      where customer_id = $1`, [CUST]);
    payments.markPaid("sim_cs_legacy");
    const legacy = await run("payment.reconcile");
    assertEquals(legacy.outcome, "blocked");
    assertEquals(legacy.blockedReason, "awaiting_owner");
    const req = await one<{ title: string; data_basis: Record<string, unknown> }>(`select title, data_basis from public.control_room_requests where id = $1`, [legacy.detail?.request_id]);
    assertEquals(req.data_basis.payment_ref, "sim_cs_legacy");
    assertEquals(req.data_basis.unverified, true);
    assertEquals(Number((await one<{ n: number }>(`select count(*) as n from public.payments where invoice_id = $1`, [invoiceId])).n), 0);
    assert((await journey()).stage !== "paid");

    // A ref made for another invoice is not registered either: the journey is parked and the owner asked.
    await pg.query(`update public.sales_journeys set blocked_reason = null,
      needs = needs || jsonb_build_object('payment_ref', jsonb_build_object('value', 'sim_cs_other'), 'payment_invoice_id', jsonb_build_object('value', $2::text))
      where customer_id = $1`, [CUST, other]);
    payments.markPaid("sim_cs_other");
    const stale = await run("payment.reconcile");
    assertEquals(stale.outcome, "blocked");
    assertEquals(stale.blockedReason, "binding_mismatch:payment_ref_other_invoice");
    assertEquals(stale.detail?.ref, invoiceId);
    assertEquals(Number((await one<{ n: number }>(`select count(*) as n from public.payments where invoice_id = $1`, [invoiceId])).n), 0);

    // The journey's own link, named after its invoice (as payment.request records it): paid → registered → paid.
    const link = await payments.createLink({ invoiceId });
    await pg.query(`update public.sales_journeys set blocked_reason = null,
      needs = needs || jsonb_build_object('payment_ref', jsonb_build_object('value', $2::text), 'payment_invoice_id', jsonb_build_object('value', $3::text),
        'payment_amount', jsonb_build_object('value', 1000))
      where customer_id = $1`, [CUST, link.ref, invoiceId]);
    assertEquals((await journey()).stage, "payment_pending");
    payments.markPaid(`sim_cs_${invoiceId}`);
    assertEquals((await run("payment.reconcile")).outcome, "done");
    assertEquals((await journey()).stage, "paid");
  } finally {
    await pg.close();
  }
});
