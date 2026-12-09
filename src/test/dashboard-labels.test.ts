import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// QA RC-002/003/009: the dashboard mixed periods without naming them and showed
// hardcoded English on Danish pages. Guard the labels at source level.
const SRC = readFileSync('src/pages/app/Dashboard.tsx', 'utf8');

describe('dashboard labels', () => {
  it('has no hardcoded English tile labels', () => {
    for (const label of ['label: "Cash collected"', 'label: "Pressure"', 'label: "Workload"', '>Today signal<', 'label="Leads"', 'label="Team"', 'eyebrow="Revenue"', 'eyebrow="Focus"', '>Home<']) {
      expect(SRC, label).not.toContain(label);
    }
  });

  it('names the period of every count that is not all-time', () => {
    expect(SRC).toContain('tx("Nye leads i måneden"');
    expect(SRC).toContain('tx("Indbetalt denne måned"');
    expect(SRC).toContain('tx("Faktureret denne måned"');
    expect(SRC).toContain('tx("Betalte fakturaer i alt"');
  });

  it('does not call a company with payment history a first active month', () => {
    expect(SRC).not.toContain('første aktive måned');
  });
});
