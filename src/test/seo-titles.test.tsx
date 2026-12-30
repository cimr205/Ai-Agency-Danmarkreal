import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { SeoManager } from '@/components/SeoManager';

const titleFor = (path: string) => {
  render(<MemoryRouter initialEntries={[path]}><SeoManager /></MemoryRouter>);
  return document.title;
};

afterEach(cleanup);

describe('page titles', () => {
  it.each(['/da/invite', '/en/q/abc123', '/da/phone-companion'])('%s is not titled as a missing page', (path) => {
    expect(titleFor(path)).not.toMatch(/ikke fundet|not found/i);
  });
  it.each(['/da/q', '/da/invite/noget'])('%s is still a missing page', (path) => {
    expect(titleFor(path)).toContain('Side ikke fundet');
  });
  it('still marks an unknown page as not found', () => {
    expect(titleFor('/da/findes-ikke')).toContain('Side ikke fundet');
  });
});
