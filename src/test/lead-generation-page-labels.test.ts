import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import da from '@/messages/da.json';
import en from '@/messages/en.json';
import de from '@/messages/de.json';

// QA RC-004/005: lead-gen stores company data only (#55), so the results table
// must not promise a contact person or a personal LinkedIn queue, and search
// statuses must be translated instead of raw codes.
const SRC = readFileSync('src/pages/app/crm/LeadGenerationPage.tsx', 'utf8');

describe('Lead Generation page', () => {
  it('shows no contact-person column or LinkedIn outreach queue', () => {
    expect(SRC).not.toMatch(/Kontaktperson|contact_person_name|useQueueLinkedInOutreach|linkedinOutreach\.queueSelected/);
  });

  it('translates search statuses and table words in every language', () => {
    expect(SRC).toContain('t(`leadGen.sessionStatus.${s.status}`)');
    expect(SRC).not.toContain('<TableHead>Kilder</TableHead>');
    expect(SRC).not.toContain(' reviews)');
    for (const messages of [da, en, de]) {
      const lg = (messages as { leadGen: Record<string, unknown> }).leadGen;
      expect(Object.keys(lg.sessionStatus as object).sort()).toEqual(['cancelled', 'done', 'failed', 'pending', 'running']);
      expect(lg.colSources).toBeTruthy();
      expect(String(lg.reviewCount)).toContain('{count}');
    }
  });
});
