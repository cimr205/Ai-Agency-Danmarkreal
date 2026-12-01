import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { proposeEmailDrafts } from '@/mastra/agents/crm/email-drafter';
import { createActionProposer } from '@/mastra/tools/action-proposal';
import { isRecipient, parseAddress } from '../../supabase/functions/_shared/emailRecipients';

const source = (name: string) => readFileSync(`supabase/functions/${name}/index.ts`, 'utf-8');

describe('isRecipient', () => {
  it('finds the exact address in both stored formats, ignoring case', () => {
    expect(isRecipient(['bo@firma.dk'], 'Bo@Firma.dk ')).toBe(true);
    expect(isRecipient(['Anna <anna@firma.dk>', 'Bo Hansen <BO@firma.dk>'], 'bo@firma.dk')).toBe(true);
    // gmail-sync splits on commas, so a quoted name can be cut in two.
    expect(isRecipient(['"Hansen', 'Bo" <bo@firma.dk>'], 'bo@firma.dk')).toBe(true);
  });

  it('never matches an empty address or part of one', () => {
    for (const empty of ['', '  ', null, undefined]) expect(isRecipient(['bo@firma.dk', ''], empty)).toBe(false);
    expect(isRecipient(['bo@firma.dk'], 'o@firma.dk')).toBe(false);
    expect(isRecipient(['bo@firma.dk.evil.com'], 'bo@firma.dk')).toBe(false);
    expect(isRecipient(['"bo@firma.dk" <other@firma.dk>'], 'bo@firma.dk')).toBe(false);
    expect(isRecipient(['bo@firma.dk'], '%')).toBe(false);
    expect(isRecipient('bo@firma.dk', 'bo@firma.dk')).toBe(false);
    expect(isRecipient(null, 'bo@firma.dk')).toBe(false);
  });

  it('only accepts one plain address', () => {
    expect(parseAddress('a@b.dk, c@d.dk')).toBeNull();
    expect(parseAddress('Navn')).toBeNull();
  });
});

// Deno functions cannot run here, so these check the source.
describe('edge functions and leads without an email', () => {
  it('ai-email-writer only reads the caller\'s own emails, and never matches in SQL', () => {
    const src = source('ai-email-writer');
    const query = src.slice(src.indexOf('.from("emails")'), src.indexOf('.limit(300)'));
    expect(query).toMatch(/\.eq\("company_id", callerProfile\.company_id\)/);
    expect(query).toMatch(/\.eq\("user_id", user\.id\)/);
    expect(src).not.toMatch(/\.ilike\(/);
    expect(src).toMatch(/if \(emailsErr\)/);
  });

  it('ai-email-writer refuses before it uses quota', () => {
    const src = source('ai-email-writer');
    expect(src.indexOf('LEAD_WITHOUT_EMAIL')).toBeGreaterThan(0);
    expect(src.indexOf('LEAD_WITHOUT_EMAIL')).toBeLessThan(src.indexOf('increment_usage_quota'));
  });

  it('dinero-sync never sends an empty email', () => {
    expect(source('dinero-sync')).not.toMatch(/email: (?:invoice\.customers|customer)\.email,/);
  });
});

describe('email drafts', () => {
  it('skips a lead with an empty email and says why', async () => {
    const submit = vi.fn(async () => ({ id: 'a', status: 'awaiting_approval' as const }));
    const lead = { name: 'Bo', relationship: 'inbound_lead' };
    const result = await proposeEmailDrafts(createActionProposer(submit), [
      { ...lead, id: 'without', email: ' ' },
      { ...lead, id: 'with', email: 'bo@firma.dk' },
    ], 'opfølgning');
    expect(result).toEqual([
      { recipientId: 'without', status: 'skipped', reason: 'no email address' },
      { recipientId: 'with', status: 'proposed' },
    ]);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
