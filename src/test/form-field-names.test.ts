import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// QA run 2 (2026-12-02): several form fields had a visible label that was not
// linked to the field, so screen readers announced unnamed inputs. The E2E
// suite now finds these fields by label, so a regression also breaks E2E.
const read = (p: string) => readFileSync(p, 'utf8');

describe('form fields are named by their labels', () => {
  it('Add Lead: name, email, phone and company', () => {
    const src = read('src/pages/app/crm/LeadsPage.tsx');
    for (const id of ['lead-name', 'lead-email', 'lead-phone', 'lead-company']) {
      expect(src, id).toContain(`htmlFor="${id}"`);
      expect(src, id).toContain(`id="${id}"`);
    }
  });

  it('invoice and quote lines name quantity, unit price and description per line', () => {
    for (const p of ['src/pages/app/finance/InvoicesPage.tsx', 'src/pages/app/finance/QuotesPage.tsx']) {
      const src = read(p);
      for (const key of ['pages.invoices.quantity', 'pages.invoices.unitPrice', 'pages.invoices.description']) {
        expect(src, `${p} ${key}`).toContain(`aria-label={\`\${t('${key}')} \${`);
      }
    }
    // Quotes and invoices share the VAT fields; each control has its own label.
    for (const p of ['src/pages/app/finance/InvoicesPage.tsx', 'src/pages/app/finance/QuotesPage.tsx']) {
      expect(read(p), p).toContain('<VatTreatmentFields');
    }
    const vat = read('src/components/finance/VatTreatmentFields.tsx');
    for (const field of ['treatment', 'rate', 'note']) {
      expect(vat).toContain(`htmlFor={\`\${id}-${field}\`}`);
      expect(vat).toContain(`id={\`\${id}-${field}\`}`);
    }
  });

  it('Tasks: assignee, related customer/lead and deal; customers can be linked', () => {
    const src = read('src/pages/app/work/TasksPage.tsx');
    for (const id of ['task-assignee', 'task-related', 'task-deal']) {
      expect(src, id).toContain(`htmlFor="${id}"`);
      expect(src, id).toContain(`id="${id}"`);
    }
    expect(src).toContain('useCustomers({ enabled: isCreateOpen })');
    // A converted lead is offered only as its customer (QA RC-023).
    expect(src).toContain('.filter(l => !l.converted_customer_id)');
    expect(read('src/pages/app/finance/QuotesPage.tsx')).toContain('.filter(l => !l.converted_customer_id)');
    expect(read('src/hooks/api/useTasks.ts')).toContain('related:customers!tasks_lead_id_fkey(id, name, record_type)');
  });
});
