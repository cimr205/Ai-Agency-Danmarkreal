import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hasSeparateNativeConnection, nativeConnectionPage } from '../lib/gmailConnection';

// QA ISS-001: "Forbundet" in Connected apps (Composio, per company, table
// `integrations`) must never be read as "Smart Inbox is connected" (Google
// OAuth, per user, table `email_accounts`).
describe('Gmail has a separate native connection (ISS-001)', () => {
  it('flags gmail and points to Smart Inbox', () => {
    expect(hasSeparateNativeConnection('gmail')).toBe(true);
    expect(nativeConnectionPage('gmail')).toBe('email/emails');
  });

  it('does not flag providers without a native module connection', () => {
    for (const p of ['slack', 'notion', 'stripe', 'googlecalendar', 'toString', '__proto__']) {
      expect(hasSeparateNativeConnection(p)).toBe(false);
      expect(nativeConnectionPage(p)).toBeNull();
    }
  });
});

describe('Connected apps page stays truthful about Gmail (ISS-001)', () => {
  const src = readFileSync(resolve(__dirname, '../pages/app/workspace/ConnectedAppsPage.tsx'), 'utf8');

  it('Gmail catalog entry does not claim to power the inbox', () => {
    const line = src.split('\n').find((l) => l.includes('provider: "gmail"')) ?? '';
    expect(line).not.toBe('');
    expect(line).not.toMatch(/Indbakke|Inbox|Tråde|Threads/);
  });

  it('shows the separate-connection note in both the connected and connect views', () => {
    const uses = src.match(/<SeparateConnectionNote\b/g) ?? [];
    expect(uses.length).toBe(2);
  });
});
