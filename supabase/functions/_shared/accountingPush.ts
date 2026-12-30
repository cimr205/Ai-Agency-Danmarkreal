// Pushing an invoice to the bookkeeping system (e-conomic, Dinero): the lines
// are sent excluding VAT, and each invoice is created there at most once.
// No URL imports, so it can be tested.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface PushLine { description: string; quantity: number; unitPrice: number }

const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * The invoice's lines excluding VAT. Invoices written with "prices incl. VAT"
 * store gross line prices next to a net subtotal; sent as they are, VAT would
 * be added twice. Refuses lines that match neither total.
 */
export function netLines(invoice: {
  lines?: unknown; notes?: string | null; subtotal?: number | string | null; vat_amount?: number | string | null; amount?: number | string | null;
}): PushLine[] {
  const total = Number(invoice.amount ?? 0);
  const subtotal = Number(invoice.subtotal) || round(total - Number(invoice.vat_amount ?? 0));
  const raw = Array.isArray(invoice.lines) ? invoice.lines as Array<Record<string, unknown>> : [];
  if (!raw.length) return [{ description: invoice.notes || "Faktura", quantity: 1, unitPrice: subtotal }];
  const lines = raw.map((l) => ({
    description: String(l.description || l.name || "Vare"),
    quantity: Number(l.quantity) || 1,
    unitPrice: Number(l.unitPrice ?? l.unit_price ?? l.price ?? 0),
  }));
  const sum = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const close = (target: number) => Math.abs(sum - target) <= 0.01 * lines.length + 0.005;
  if (close(subtotal)) return lines;
  if (!close(total) || !(sum > 0)) throw new Error("The invoice lines do not add up to the invoice total; correct the invoice before sending it to accounting");
  // Gross lines: one net amount per line, the last taking the rounding, so they add up exactly.
  let used = 0;
  return lines.map((l, i) => {
    const net = i === lines.length - 1 ? round(subtotal - used) : round(l.quantity * l.unitPrice * subtotal / sum);
    used = round(used + net);
    return { description: l.quantity === 1 ? l.description : `${l.description} (× ${l.quantity})`, quantity: 1, unitPrice: net };
  });
}

/**
 * Neither integration sends a VAT code yet, so the provider would apply its own
 * (Danish 25 %). Anything else must be booked by hand until the codes are mapped.
 */
export function assertSupportedVat(invoice: { vat_rate?: number | string | null; vat_treatment?: string | null }): void {
  const rate = Number(invoice.vat_rate ?? 25);
  if (rate === 25 && (!invoice.vat_treatment || invoice.vat_treatment === "dk" || invoice.vat_treatment === "custom")) return;
  throw new Error(
    "Kun fakturaer med 25 % dansk moms kan overføres til regnskabssystemet. Bogfør denne faktura manuelt. / " +
    "Only invoices with 25% Danish VAT can be sent to accounting. Book this invoice by hand.",
  );
}

export const UNCONFIRMED_MESSAGE =
  "An earlier transfer of this invoice is running or ended without an answer. Check the accounting system before sending it again.";

/** A 4xx answer means nothing was created, so the invoice may be sent again. */
export const refused = (error: unknown) => {
  const status = (error as { status?: number })?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408;
};

/**
 * Creates the invoice at the provider once. The reservation is kept when the
 * outcome is unknown (timeout, 5xx), because sending again could duplicate it.
 */
export async function pushOnce(
  db: Db,
  key: { companyId: string; invoiceId: string; provider: "economic" | "dinero"; retryUnconfirmed?: boolean },
  send: () => Promise<string | null>,
): Promise<{ externalRef: string | null; replay: boolean }> {
  const table = () => db.from("accounting_invoice_pushes");
  const mine = (q: any) => q.eq("invoice_id", key.invoiceId).eq("provider", key.provider).eq("company_id", key.companyId);
  const { error } = await table().insert({ company_id: key.companyId, invoice_id: key.invoiceId, provider: key.provider });
  if (error) {
    if (error.code !== "23505") throw new Error(`Transfer could not be reserved: ${error.message}`);
    const { data, error: readError } = await mine(table().select("state,external_ref")).maybeSingle();
    if (readError) throw new Error(`Transfer lookup failed: ${readError.message}`);
    if (data?.state === "done") return { externalRef: data.external_ref, replay: true };
    if (!key.retryUnconfirmed) throw new Error(UNCONFIRMED_MESSAGE);
  }
  let externalRef: string | null;
  try {
    externalRef = await send();
  } catch (e) {
    if (refused(e)) await mine(table().delete());
    throw e;
  }
  const { error: doneError } = await mine(table().update({ state: "done", external_ref: externalRef }));
  if (doneError) console.error("accounting transfer could not be recorded", doneError.message);
  return { externalRef, replay: false };
}
