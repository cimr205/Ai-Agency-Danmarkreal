import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  NEXT_STEPS,
  parseStrategy,
  strategyBlock,
  strategyUserPrompt,
  type StrategyOffer,
} from '../../supabase/functions/_shared/callStrategy';
import { savedStrategy } from '@/hooks/api/useCallStrategy';
import { I18nProvider } from '@/lib/i18n';

const offers: StrategyOffer[] = [
  { name: 'Hjemmeside', description: 'Nye hjemmesider til håndværkere', target_customers: 'VVS og el', not_included: 'Hosting', price_note: 'Fra 15.000 kr.' },
  { name: 'SEO', description: 'Synlighed på Google', target_customers: '', not_included: '', price_note: null },
];
const lead = { name: 'Holm VVS', company_name: 'Holm VVS ApS', industry: 'plumber', city: 'Randers', notes: 'CVR: 11111111', tags: ['lead-gen'] };
const answer = (over: Record<string, unknown> = {}) => JSON.stringify({
  status: 'ready_for_review', summary: 'Lokal VVS-virksomhed.', why_company: ['Har en ældre hjemmeside'],
  offers: ['hjemmeside', 'Ukendt ydelse'], opening: 'Hej, jeg ringer fra Firma.',
  questions: [{ ask: 'Hvordan får I nye kunder i dag?', purpose: 'situation', if_yes: 'Spørg ind', if_no: 'Tak' }],
  objections: [{ objection: 'Vi har ikke tid', answer: 'Hvornår passer det bedre?' }],
  next_step: 'agree_meeting', stop_if: ['De siger nej tak'], unknowns: ['Hvem beslutter'], ...over,
});
const now = new Date('2026-12-02T12:00:00Z');

describe('strategyBlock', () => {
  it('never makes a strategy for a reklamebeskyttet lead or without approved offers', () => {
    expect(strategyBlock({ ...lead, tags: ['lead-gen', 'reklamebeskyttet'] }, offers)).toBe('protected');
    expect(strategyBlock({ ...lead, notes: 'REKLAMEBESKYTTET i CVR – ring ikke' }, offers)).toBe('protected');
    expect(strategyBlock(lead, [])).toBe('no_approved_offers');
    expect(strategyBlock(lead, offers)).toBeNull();
  });
});

describe('strategyUserPrompt', () => {
  it('includes the lead facts and only the approved offers, with limited length', () => {
    const prompt = strategyUserPrompt({ ...lead, notes: 'x'.repeat(10_000) }, offers, null);
    expect(prompt).toContain('Holm VVS ApS');
    expect(prompt).toContain('Fra 15.000 kr.');
    expect(prompt).toContain('Ingen målgruppe angivet.');
    expect(prompt.length).toBeLessThan(5_000);
  });
});

describe('parseStrategy', () => {
  it('keeps only approved offer names, with their exact spelling', () => {
    const strategy = parseStrategy(`Her er den:\n${answer()}`, offers, now);
    expect(strategy).toMatchObject({ status: 'ready_for_review', offers: ['Hjemmeside'], next_step: 'agree_meeting', generated_at: now.toISOString() });
    expect(strategy?.questions).toHaveLength(1);
  });

  it('marks the lead as not a fit when no approved offer is used', () => {
    expect(parseStrategy(answer({ offers: ['Noget andet'] }), offers, now)).toMatchObject({ status: 'not_a_fit', offers: [], next_step: 'agree_meeting' });
    expect(parseStrategy(answer({ status: 'not_a_fit', offers: [], next_step: 'nonsense' }), offers, now)?.next_step).toBe('end_call');
  });

  it('rejects unusable answers', () => {
    expect(parseStrategy('no json here', offers, now)).toBeNull();
    expect(parseStrategy('{"status":', offers, now)).toBeNull();
    expect(parseStrategy('[1,2]', offers, now)).toBeNull();
    expect(parseStrategy(answer({ questions: [], opening: '' }), offers, now)).toBeNull();
  });

  it('limits sizes and ignores wrong types', () => {
    const strategy = parseStrategy(answer({
      why_company: ['a', 1, 'b', 'c', 'd'],
      questions: Array.from({ length: 9 }, (_, i) => ({ ask: `Q${i}`, purpose: 'bogus' })),
      opening: 'x'.repeat(1_000),
    }), offers, now)!;
    expect(strategy.why_company).toEqual(['a', 'b', 'c']);
    expect(strategy.questions).toHaveLength(5);
    expect(strategy.questions[0].purpose).toBe('situation');
    expect(strategy.opening.length).toBe(400);
    expect(NEXT_STEPS).toContain(strategy.next_step);
  });
});

describe('savedStrategy', () => {
  it('reads only strategies, not other AI text on the lead', () => {
    expect(savedStrategy(JSON.stringify(parseStrategy(answer(), offers, now)))).toMatchObject({ version: 'call_strategy_v1' });
    expect(savedStrategy('Ring tirsdag')).toBeNull();
    expect(savedStrategy('{"version":"other"}')).toBeNull();
    expect(savedStrategy(null)).toBeNull();
  });
});

const mutate = vi.fn();
vi.mock('@/lib/functions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/functions')>()),
}));
vi.mock('@/hooks/api/useCallStrategy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/api/useCallStrategy')>()),
  useCreateCallStrategy: () => ({ mutate, isPending: false, isError: false, error: null }),
}));

describe('CallStrategyPanel', async () => {
  const { CallStrategyPanel } = await import('@/components/power-dialer/CallStrategyPanel');
  const show = (aiRecommendation: string | null) => render(
    <MemoryRouter><I18nProvider locale="da"><CallStrategyPanel lead={{ id: 'lead-1', ai_recommendation: aiRecommendation }} /></I18nProvider></MemoryRouter>,
  );

  it('shows a saved strategy as plain text with a review note', () => {
    show(JSON.stringify(parseStrategy(answer({ summary: '<b>fed</b>' }), offers, now)));
    expect(screen.getByText('<b>fed</b>')).toBeInTheDocument();
    expect(screen.getByText('Hvordan får I nye kunder i dag?')).toBeInTheDocument();
    expect(screen.getByText(/AI-forslag: tjek det, før du bruger det/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Opdater' })).toBeInTheDocument();
  });

  it('explains why there is no strategy', () => {
    mutate.mockImplementation((_id, opts) => opts.onSuccess({ blocked: 'protected' }));
    show(null);
    fireEvent.click(screen.getByRole('button', { name: 'Lav strategi' }));
    expect(screen.getByText(/Reklamebeskyttet: der laves ingen strategi/)).toBeInTheDocument();
  });

  it('links to the offers when none are approved', () => {
    mutate.mockImplementation((_id, opts) => opts.onSuccess({ blocked: 'no_approved_offers' }));
    show(null);
    fireEvent.click(screen.getByRole('button', { name: 'Lav strategi' }));
    expect(screen.getByRole('link', { name: 'Gå til ydelser' })).toHaveAttribute('href', '/da/app/settings/company');
  });
});

describe('lead-call-strategy function', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('supabase/functions/lead-call-strategy/index.ts', 'utf8');

  it('loads the lead and offers by the caller\'s company, and takes only the lead id from the browser', () => {
    expect(src).toMatch(/from\("customers"\)[\s\S]*?\.eq\("id", leadId\)\.eq\("company_id", companyId\)/);
    expect(src).toMatch(/from\("tenant_offers"\)[\s\S]*?\.eq\("company_id", companyId\)\.eq\("status", "approved"\)/);
    expect(src).toMatch(/\(\{ lead_id: leadId \} = await req\.json\(\)\)/);
  });

  it('checks readonly, paywall and quota, and spends no quota on blocked leads', () => {
    const block = src.indexOf('strategyBlock(lead, offers)');
    expect(src.indexOf('is_readonly')).toBeLessThan(block);
    expect(src.indexOf('requireActiveCompany')).toBeLessThan(block);
    expect(src.indexOf('increment_usage_quota')).toBeGreaterThan(block);
  });

  it('logs no lead data', () => {
    for (const line of src.split('\n').filter((l) => /console\./.test(l))) expect(line).not.toMatch(/lead\.|notes|name/);
  });
});

describe('protected leads on the server', async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync('supabase/migrations/20261202130000_block_calls_to_protected_leads.sql', 'utf8');

  it('refuses call commands for a tagged lead or its number, before anything is queued', () => {
    const check = sql.indexOf("'reklamebeskyttet' = any");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(sql.indexOf('insert into public.phone_call_commands'));
    expect(sql).toMatch(/id = p_lead_id or normalized_phone = v_phone/);
  });
});
