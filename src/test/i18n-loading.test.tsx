import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import en from '@/messages/en.json';
import da from '@/messages/da.json';
import de from '@/messages/de.json';

const keys = (node: object, prefix = ''): string[] => Object.entries(node).flatMap(([k, v]) =>
  v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]).sort();

describe('one dictionary per language', () => {
  // Only the visitor's language is downloaded, so there is no other one to fall back on.
  it('has the same keys in all three languages', () => {
    expect(keys(da)).toEqual(keys(en));
    expect(keys(de)).toEqual(keys(en));
  });

  it('renders nothing until the language has arrived, then the real text', async () => {
    vi.resetModules();
    const { I18nProvider, useI18n } = await import('@/lib/i18n');
    const Probe = () => <p>{useI18n().t('pages.tasks.nextPage')}</p>;
    const { container } = render(<I18nProvider locale="da"><Probe /></I18nProvider>);
    expect(container.textContent).toBe('');
    expect(await screen.findByText(da.pages.tasks.nextPage)).toBeInTheDocument();
  });
});
