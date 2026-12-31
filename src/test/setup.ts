import "@testing-library/jest-dom";
import { loadLocale, SUPPORTED_LOCALES } from "@/lib/i18n";

// Tests render synchronously; the app loads one language on demand.
await Promise.all(SUPPORTED_LOCALES.map(loadLocale));

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

// Node 26 exposes an unavailable localStorage getter unless a file is passed.
// Pin tests to an isolated browser-compatible implementation instead.
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: createMemoryStorage(),
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
