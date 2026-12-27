import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The CSP in vercel.json has no 'unsafe-inline' for scripts, so an inline event
// handler never runs in production. That silently kept the web fonts off.
it('index.html has no inline event handlers', () => {
  expect(readFileSync('index.html', 'utf8').replace(/<!--[\s\S]*?-->/g, '')).not.toMatch(/<[^>]+\son\w+=/i);
});
