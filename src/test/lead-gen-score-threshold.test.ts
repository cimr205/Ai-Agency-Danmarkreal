import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCORE_AUTO, SCORE_FIRST_CHOICE, scoreThresholdForServer } from '@/lib/leadGen/scoreThreshold';

// QA RC-006 (2026-12-08): at 0 the server applied its own minimum (7, or 15
// off-topic), but at 5 it applied 5, so moving the slider up let MORE weak
// leads through.
describe('Lead Generation min. score slider', () => {
  it('"Automatic" sends no threshold, so the server keeps its own default', () => {
    expect(scoreThresholdForServer(SCORE_AUTO)).toBeUndefined();
  });

  it('every real choice is at least the server default, and grows with the slider', () => {
    let last = 0;
    for (let v = SCORE_AUTO + 5; v <= 100; v += 5) {
      const sent = scoreThresholdForServer(v)!;
      expect(sent).toBeGreaterThanOrEqual(SCORE_FIRST_CHOICE);
      expect(sent).toBeGreaterThan(last);
      last = sent;
    }
  });

  it('the first choice is not below any default the server uses', () => {
    const src = readFileSync('supabase/functions/_shared/leadDiscovery.ts', 'utf8');
    const m = src.match(/export function minimumScore[\s\S]*?return offTopic \? (\d+) : (\d+);/);
    expect(m, 'minimumScore defaults not found; update scoreThreshold.ts').toBeTruthy();
    expect(SCORE_FIRST_CHOICE).toBeGreaterThanOrEqual(Math.max(Number(m![1]), Number(m![2])));
  });

  it('the page uses the helper and labels the automatic position', () => {
    const page = readFileSync('src/pages/app/crm/LeadGenerationPage.tsx', 'utf8');
    expect(page).toContain('score_threshold: scoreThresholdForServer(scoreThreshold)');
    expect(page).toContain('t("leadGen.scoreAuto")');
    for (const l of ['da', 'en', 'de']) {
      const msgs = JSON.parse(readFileSync(`src/messages/${l}.json`, 'utf8'));
      expect(msgs.leadGen?.scoreAuto, l).toBeTruthy();
    }
  });
});
