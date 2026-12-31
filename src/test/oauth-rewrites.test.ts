import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('OAuth return addresses', () => {
  it('every top-level /auth callback route is also served by the host', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    const routes = [...app.matchAll(/path="(\/auth\/[a-z]+\/callback)"/g)].map((m) => m[1]);
    const rewrites = (JSON.parse(readFileSync('vercel.json', 'utf8')).rewrites as Array<{ source: string }>).map((r) => r.source);
    expect(routes.length).toBeGreaterThan(1);
    expect(routes.filter((r) => !rewrites.includes(r))).toEqual([]);
  });
});
