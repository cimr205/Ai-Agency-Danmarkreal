/** Workspace event codes are shown as words in da, en and de. */
import { afterEach, describe, expect, it } from 'vitest';
import { workspaceEventLabel } from '@/lib/workspaceEvents';

const at = (path: string) => window.history.pushState({}, '', path);
afterEach(() => at('/'));

describe('journey.binding_rejected', () => {
  it('has a label in every language, never the raw code', () => {
    at('/en/app/autopilot');
    expect(workspaceEventLabel('journey.binding_rejected')).toBe('Sales journey: quote or invoice not linked');
    at('/da/app/autopilot');
    expect(workspaceEventLabel('journey.binding_rejected')).toBe('Salgsforløb: tilbud eller faktura ikke tilknyttet');
    at('/de/app/autopilot');
    expect(workspaceEventLabel('journey.binding_rejected')).toBe('Verkaufsprozess: Angebot oder Rechnung nicht zugeordnet');
  });
});
