import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requiredContactColumns } from '../../supabase/functions/_shared/leadDiscovery';

const LEAD_GEN = readFileSync('supabase/functions/lead-gen-api/index.ts', 'utf8');
const PAGE = readFileSync('src/pages/app/crm/LeadGenerationPage.tsx', 'utf8');

describe('"Skal have email / telefon / website"', () => {
  it('maps each ticked box to the result column it requires', () => {
    expect(requiredContactColumns({ must_have_email: true })).toEqual(['business_email']);
    expect(requiredContactColumns({ must_have_phone: true, must_have_website: true })).toEqual(['phone', 'website']);
    expect(requiredContactColumns({ must_have_email: true, must_have_phone: true, must_have_website: true }))
      .toEqual(['business_email', 'phone', 'website']);
  });

  it('requires nothing when no box is ticked', () => {
    expect(requiredContactColumns({})).toEqual([]);
    expect(requiredContactColumns({ must_have_email: undefined, must_have_phone: false })).toEqual([]);
    expect(requiredContactColumns(null)).toEqual([]);
  });

  it('skips results without the required field while searching', () => {
    expect(LEAD_GEN).toMatch(/if \(filters\.must_have_email && !hasUsableEmail\)/);
    expect(LEAD_GEN).toMatch(/if \(filters\.must_have_phone && !phone\)/);
    expect(LEAD_GEN).toMatch(/if \(filters\.must_have_website && !hasWebsite\)/);
  });

  // The SMTP check removes an invalid email from a saved result, so a search
  // with "Skal have email" used to show and import leads without an email.
  it('shows only results that still meet the boxes', () => {
    const get = LEAD_GEN.slice(LEAD_GEN.indexOf('req.method === "GET" && action === "sessions" && resourceId && !subAction'));
    expect(get.slice(0, 2500)).toMatch(/for \(const column of requiredContactColumns\(session\.filters\)\) resultsQuery = resultsQuery\.not\(column, "is", null\)/);
  });

  it('never imports a result that has lost a required field', () => {
    const imp = LEAD_GEN.slice(LEAD_GEN.indexOf('subAction === "import"'));
    expect(imp.slice(0, 2500)).toMatch(/requiredContactColumns\(importSession\.filters\)/);
    expect(imp.slice(0, 2500)).toMatch(/for \(const column of required\) page = page\.not\(column, "is", null\)/);
  });

  it('counts only results that still meet the boxes', () => {
    expect(LEAD_GEN).toMatch(/for \(const column of requiredContactColumns\(filters\)\) q = q\.not\(column, "is", null\)/);
    expect(LEAD_GEN).toMatch(/counted\(\),\s*counted\(\)\.eq\("email_status", "verified"\),\s*counted\(\)\.gte\("lead_score", 60\)/);
  });

  it('sends the boxes with the search', () => {
    expect(PAGE).toMatch(/must_have_email: mustEmail \|\| undefined/);
    expect(PAGE).toMatch(/must_have_phone: mustPhone \|\| undefined/);
    expect(PAGE).toMatch(/must_have_website: mustWebsite \|\| undefined/);
  });

  it('loading a saved search sets every box, so an old tick never carries over', () => {
    expect(PAGE).toContain('setMustEmail(!!f.must_have_email);');
    expect(PAGE).toContain('setMustPhone(!!f.must_have_phone);');
    expect(PAGE).toContain('setMustWebsite(!!f.must_have_website);');
  });
});
