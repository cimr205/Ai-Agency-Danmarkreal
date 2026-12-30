// The conductor checks the binding, then asks for a side effect. A quote that
// moves in between (20261231020000) is refused by the database under lock: the
// journey is parked as a binding mismatch, nothing is mailed, linked or invoiced.
// The move is injected right before the RPC, which is the window the check
// alone cannot close. Runs the real conductor handlers on PGlite; nothing leaves the process.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { migratedDb, serviceClient } from "../../../tests/pglite_supabase.ts";
import { type ConductorPorts, executeClaimedJourney, type JourneyRow } from "./conductor.ts";
import { SimulatedEmailProvider, SimulatedPaymentProvider } from "./providers.ts";

const CO = "9e000000-0000-0000-0000-0000000000a1";
const OWNER = "9e000000-0000-0000-0000-0000000000a2";
const CUST = "9e000000-0000-0000-0000-0000000000c1";
const OTHER = "9e000000-0000-0000-0000-0000000000c2";
const Q_DRAFT = "9e000000-0000-0000-0000-0000000000e1";
const Q_ACCEPTED = "9e000000-0000-0000-0000-0000000000e2";

Deno.test("a quote that moves between the conductor's check and the side effect is refused under lock", async () => {
  const pg = await migratedDb();
  const base = serviceClient(pg);
  const seen: Array<[string, Record<string, unknown>]> = [];
  let before: Record<string, () => Promise<unknown>> = {};
  // The race: something else commits just before the conductor's RPC runs.
  const db = { ...base, rpc: async (fn: string, args: Record<string, unknown> = {}) => {
    seen.push([fn, args]);
    const hook = before[fn];
    if (hook) { delete before[fn]; await hook(); }
    return base.rpc(fn, args);
  } };
  const one = async <T>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0];
  const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: number }>(sql, params)).n);
  const h = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const email = new SimulatedEmailProvider(base);
  const ports: ConductorPorts = {
    db, email, payments: new SimulatedPaymentProvider("http://localhost:8080"), appUrl: "http://localhost:8080", worker: "race-test",
    now: () => new Date(), randomToken: () => crypto.randomUUID(), sha256Hex: h,
  };
  const journey = () => one<JourneyRow & { stage: string }>(`select * from public.sales_journeys where customer_id = $1`, [CUST]);
  const run = async (action: string) => {
    await pg.query(`update public.sales_journeys set next_action = $2, next_action_at = now(), blocked_reason = null where customer_id = $1`, [CUST, action]);
    return executeClaimedJourney(ports, { run_id: crypto.randomUUID(), journey: await journey() });
  };
  const approve = async (requestId: unknown) => {
    await pg.exec("begin");
    await pg.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true),
      set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`, [OWNER]);
    await pg.query(`select public.decide_control_room_request($1, 'approved_once')`, [requestId]);
    await pg.exec("commit");
  };
  const asService = () => pg.query(`select set_config('request.jwt.claim.role', 'service_role', false),
    set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.jwt.claim.sub', '', false)`);

  try {
    await pg.exec(`
      insert into public.companies(id, name) values ('${CO}', 'Conductor race');
      update public.companies set trial_ends_at = now() + interval '30 days' where id = '${CO}';
      insert into auth.users(id, email) values ('${OWNER}', 'conductor-race@test.local');
      update public.profiles set company_id = '${CO}' where user_id = '${OWNER}';
      delete from public.user_roles where user_id = '${OWNER}';
      insert into public.user_roles(user_id, role, company_id) values ('${OWNER}', 'owner', '${CO}');
      insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
        ('${CUST}', '${CO}', 'Kunde Race', 'kunde@race.test', 'customer', 'customer', '${OWNER}'),
        ('${OTHER}', '${CO}', 'Anden Race', 'anden@race.test', 'customer', 'customer', '${OWNER}');
      insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis)
        values ('${CO}', '${CUST}', 'kunde@race.test', 'email', 'inbound_inquiry');
      select public.journey_for_customer('${CO}', '${CUST}', 'crm', 'opportunity');`);
    const quote = (id: string, total: number) => pg.query(
      `insert into public.quotes(id, company_id, created_by, title, status, customer_id, lines, subtotal, vat_rate, vat_amount, total)
       values ($1, $2, $3, $4, 'draft', $5, $6, $7, 25, $8, $9)`,
      [id, CO, OWNER, `Tilbud ${total}`, CUST, JSON.stringify([{ description: "Arbejde", quantity: 1, unit_price: total * 0.8, total: total * 0.8 }]),
        total * 0.8, total * 0.2, total]);

    // ── quote.send: the draft moves to another customer while the mail is being prepared.
    await quote(Q_DRAFT, 1000);
    assertEquals((await journey()).quote_id, Q_DRAFT);
    const asked = await run("quote.send");
    assertEquals(asked.blockedReason, "awaiting_owner", JSON.stringify(asked));
    await approve(asked.detail?.request_id);
    await asService();
    before = { ai_prepare_quote_delivery: () => pg.query(`update public.quotes set customer_id = $2 where id = $1`, [Q_DRAFT, OTHER]) };
    const mailsBefore = email.sent.length;
    const moved = await run("quote.send");
    assertEquals(moved.outcome, "blocked", JSON.stringify(moved));
    assertEquals(moved.blockedReason, "binding_mismatch:binding_changed");
    const prepare = seen.find(([fn]) => fn === "ai_prepare_quote_delivery")?.[1];
    assertEquals(prepare?._journey_id, (await journey()).id, "the journey it checked is passed along");
    assertEquals(prepare?._customer_id, CUST, "and the customer");
    assertEquals(email.sent.length, mailsBefore, "nothing is mailed");
    assertEquals(await count(`select count(*) as n from public.quote_acceptance_links where quote_id = $1`, [Q_DRAFT]), 0, "no link exists for the moved quote");
    assertEquals((await one<{ status: string }>(`select status from public.quotes where id = $1`, [Q_DRAFT])).status, "draft");
    assertEquals(await count(`select count(*) as n from public.control_room_requests where journey_id = $1 and status = 'open'
      and data_basis ->> 'reason' = 'binding_changed'`, [(await journey()).id]), 1, "the owner is asked once");

    // ── invoice.create: the journey is rebound (here: unbound) just before the invoice is made.
    await quote(Q_ACCEPTED, 2000);
    assertEquals((await journey()).quote_id, Q_ACCEPTED, "the new draft binds");
    await base.rpc("ai_send_quote", { _company_id: CO, _quote_id: Q_ACCEPTED, _token_hash: await h("tok-race"), _actor: OWNER });
    const acc = await base.rpc("accept_quote_by_token", { _token_hash: await h("tok-race"), _name: "Kunde Race", _ip_hash: null, _user_agent: null });
    assertEquals((acc.data as { status: string }).status, "accepted");
    assertEquals((await journey()).stage, "accepted");
    const askedInvoice = await run("invoice.create");
    assertEquals(askedInvoice.blockedReason, "awaiting_owner", JSON.stringify(askedInvoice));
    await approve(askedInvoice.detail?.request_id);
    await asService();
    before = { ai_invoice_from_quote: () => pg.query(`update public.sales_journeys set quote_id = null where customer_id = $1`, [CUST]) };
    const rebound = await run("invoice.create");
    assertEquals(rebound.outcome, "blocked", JSON.stringify(rebound));
    assertEquals(rebound.blockedReason, "binding_mismatch:binding_changed");
    assertEquals(await count(`select count(*) as n from public.invoices where quote_id = $1`, [Q_ACCEPTED]), 0, "no invoice is made");
    const action = await one<{ status: string }>(`select status from public.autopilot_actions where id = $1`, [askedInvoice.detail?.action_id]);
    assertEquals(action.status, "failed", "the approved action is recorded as not done");

    // Bound again, the same approved step invoices exactly that quote.
    await pg.query(`update public.sales_journeys set quote_id = $2 where customer_id = $1`, [CUST, Q_ACCEPTED]);
    const seenBefore = seen.length;
    const made = await run("invoice.create");
    assert(seen.slice(seenBefore).some(([fn, a]) => fn === "ai_invoice_from_quote" && a._customer_id === CUST), "the invoice call carries the binding");
    assertEquals(made.outcome, "done", JSON.stringify(made));
    assertEquals(await count(`select count(*) as n from public.invoices where quote_id = $1`, [Q_ACCEPTED]), 1);
  } finally {
    await pg.close();
  }
});
