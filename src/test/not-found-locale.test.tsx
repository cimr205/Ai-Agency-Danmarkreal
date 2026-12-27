import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import NotFound from '@/pages/NotFound';

afterEach(cleanup);

it.each([
  ['da', 'Siden findes ikke.'],
  ['en', 'Page not found.'],
  ['de', 'Seite nicht gefunden.'],
])('answers an unknown /%s page in that language', (locale, heading) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <MemoryRouter initialEntries={[`/${locale}/nope`]}>
      <Routes><Route path="/:locale/*" element={<NotFound />} /></Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole('heading').textContent).toBe(heading);
});
