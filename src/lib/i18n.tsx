import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type Locale = 'en' | 'da' | 'de';

const LOCALES: Locale[] = ['en', 'da', 'de'];

export const SUPPORTED_LOCALES: Locale[] = LOCALES;

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as string[]).includes(value);
}

// One language per visitor: each dictionary is its own download. src/test/i18n-loading.test.tsx
// keeps the three files at the same keys, so none needs another as a fallback.
const msgs: Partial<Record<Locale, Record<string, unknown>>> = {};
const loaders: Record<Locale, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('@/messages/en.json'),
  da: () => import('@/messages/da.json'),
  de: () => import('@/messages/de.json'),
};
const pending: Partial<Record<Locale, Promise<void>>> = {};

export function loadLocale(locale: Locale): Promise<void> {
  if (msgs[locale]) return Promise.resolve();
  pending[locale] ??= loaders[locale]()
    .then((m) => { msgs[locale] = m.default; })
    .finally(() => { delete pending[locale]; });
  return pending[locale];
}

function getNestedValue(obj: Record<string, unknown>, path: string): string | null {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return null;
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current === 'string') return current;
  return null;
}

/**
 * Resolve a translation key with automatic English fallback.
 * Never returns a raw key — always falls back to English, then to key with dots replaced by spaces.
 */
function resolve(locale: Locale, key: string): string {
  const dict = msgs[locale];
  const val = dict ? getNestedValue(dict, key) : null;
  if (val) return val;
  // Fallback to English
  if (locale !== 'en' && msgs.en) {
    const enVal = getNestedValue(msgs.en, key);
    if (enVal) return enVal;
  }
  // Last resort: humanize the key (remove prefix, replace dots with spaces)
  const last = key.split('.').pop() || key;
  return last.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase()).trim();
}

/** Translate a key for an explicit locale — for non-component code (error formatting, …) that can't use useI18n(). */
export function translate(locale: Locale, key: string): string {
  return resolve(locale, key);
}

/** Best-effort current locale for non-component code, read from the `/:locale/...` URL segment. */
export function getLocaleFromPath(pathname?: string): Locale {
  const path = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  const segment = path.split('/').filter(Boolean)[0];
  return isLocale(segment) ? segment : 'en';
}

interface I18nContextValue {
  locale: Locale;
  t: (key: string) => string;
}

export const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  t: (key) => key,
});

export function I18nProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  // Keep showing the previous language while the next one downloads.
  const [shown, setShown] = useState<Locale | null>(msgs[locale] ? locale : null);
  const active = msgs[locale] ? locale : shown;

  useEffect(() => {
    let current = true;
    loadLocale(locale).then(
      () => { if (current) setShown(locale); },
      // Offline or a replaced deploy: English if we can get it, readable labels if not.
      () => loadLocale('en').catch(() => {}).then(() => { if (current) setShown('en'); }),
    );
    return () => { current = false; };
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => ({
    locale: active ?? locale,
    t: (key: string) => resolve(active ?? locale, key),
  }), [active, locale]);

  if (!active) return null;
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
