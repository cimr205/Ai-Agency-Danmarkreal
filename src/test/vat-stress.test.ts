import { describe, expect, it } from 'vitest';
import { invoiceTotals, linesIncludeVat, roundOre } from '../lib/invoiceMath';
import { generateInvoicePdf, getTemplateOptions, type InvoicePdfData } from '../lib/invoicePdf';

// Seeded, so a failure can be reproduced.
let seed = 7;
const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const cents = (n: number) => Math.round(n * 100);

describe('VAT math under random input', () => {
  it('always adds up, keeps the typed gross total and survives a re-save', () => {
    const broken: string[] = [];
    for (let run = 0; run < 20000; run++) {
      const rate = [0, 25, 12, 7.7, 19, 100][rnd(6)];
      const inclusive = rnd(2) === 1;
      const lines = Array.from({ length: 1 + rnd(40) }, () => {
        const quantity = (1 + rnd(1000)) / (rnd(4) === 0 ? 100 : 1);
        return { total: roundOre(quantity * (rnd(10_000_00) / 100)) };
      });
      const r = invoiceTotals(lines, rate, inclusive);
      const where = `run ${run} rate ${rate} inclusive ${inclusive}`;
      if (cents(r.subtotal) + cents(r.vatAmount) !== cents(r.total)) broken.push(`sum: ${where}`);
      if (inclusive && cents(r.total) !== cents(r.lineSum)) broken.push(`gross changed: ${where}`);
      if (rate === 0 && r.vatAmount !== 0) broken.push(`VAT at 0 %: ${where}`);
      const stored = { lines, subtotal: r.subtotal, amount: r.total, vat_rate: rate, prices_include_vat: inclusive };
      const again = invoiceTotals(lines, rate, linesIncludeVat(stored));
      if (cents(again.total) !== cents(r.total)) broken.push(`drift: ${where}`);
    }
    expect(broken.slice(0, 5)).toEqual([]);
  });
});

/** Baselines (in points from the page bottom) of every text block in the PDF. */
async function textBaselines(blob: Blob) {
  const pdf = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob, 'latin1');
  });
  return [...pdf.matchAll(/BT\n([\s\S]*?)ET/g)].map(([, block]) => {
    const leading = Number(/([\d.]+) TL/.exec(block)?.[1] ?? 0);
    const start = Number(/[\d.-]+ ([\d.-]+) Td/.exec(block)?.[1]);
    return { block, lowest: start - leading * (block.match(/T\*/g)?.length ?? 0) };
  });
}

const base: InvoicePdfData = {
  invoiceNumber: 'INV-2026-0001', issuedAt: '2026-12-30', dueDate: '2027-01-13', status: 'Sent',
  companyName: 'FooterCo', companyCvr: '12345678', companyAddress: 'Testvej 1', companyEmail: 'x@footer.test', companyPhone: '',
  companyLogoUrl: '', customerName: 'Kunde GmbH', customerEmail: 'k@kunde.test', customerCountry: 'DE', customerVat: 'DE123456789',
  lines: [], subtotal: 1234567.89, vatRate: 0, vatAmount: 0, total: 1234567.89,
  vatNote: '', notes: '', formatCurrency: (n) => `${n.toFixed(2)} EUR`, locale: 'da',
};

describe('VAT invoices on the page', () => {
  it('keeps every text above the footer for long tables, VAT texts and notes', async () => {
    const vatNotes = ['', 'Omvendt betalingspligt / Reverse charge', `Omvendt betalingspligt / Reverse charge. ${'Ekstra forklaring. '.repeat(30)}`];
    const notes = ['', 'Tak for handlen', 'Betalingsbetingelser og en lang forklaring. '.repeat(40), 'linje\n'.repeat(150)];
    const lineCounts = [1, 5, 8, 10, 12, 13, 14, 15, 16, 18, 22, 60];
    const broken: string[] = [];
    let generated = 0;
    for (const { value: template } of getTemplateOptions('da')) {
      for (const count of lineCounts) {
        for (const vatNote of vatNotes) {
          const note = notes[(generated + count) % notes.length];
          const lines = Array.from({ length: count }, (_, i) => ({ description: `Ydelse ${i + 1}`, quantity: 1, unit_price: 100, total: 100 }));
          const texts = await textBaselines(await generateInvoicePdf({ ...base, lines, vatNote, notes: note }, template));
          generated++;
          const low = texts.filter((t) => !t.block.includes('FooterCo ') && !(t.lowest > 34));
          if (!texts.length || low.length) broken.push(`${template} ${count} lines, vat ${vatNote.length}, notes ${note.length}: ${low[0]?.lowest}`);
        }
      }
    }
    expect(generated).toBe(180);
    expect(broken.slice(0, 5)).toEqual([]);
  }, 120_000);
});
