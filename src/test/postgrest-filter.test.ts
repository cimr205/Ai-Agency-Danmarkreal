import { describe, expect, it } from 'vitest';
import * as app from '@/lib/postgrestFilter';
import * as edge from '../../supabase/functions/_shared/postgrestFilter.ts';

/**
 * Minimal reader for a PostgREST `or=(...)` logic tree, following its
 * grammar: conditions separated by top-level commas, a value either
 * double-quoted (backslash escapes " and \) or raw up to , or ).
 * Returns [column, operator, value] triples, or throws like PostgREST would.
 */
function parseOrList(list: string): Array<[string, string, string]> {
  const out: Array<[string, string, string]> = [];
  let i = 0;
  while (i < list.length) {
    const head = /^([a-z_]+)\.([a-z]+)\./.exec(list.slice(i));
    if (!head) throw new Error(`unparseable at ${i}: ${list.slice(i)}`);
    i += head[0].length;
    let value = '';
    if (list[i] === '"') {
      i++;
      while (i < list.length && list[i] !== '"') {
        if (list[i] === '\\') i++;
        value += list[i++];
      }
      if (list[i] !== '"') throw new Error('unterminated quote');
      i++;
    } else {
      while (i < list.length && list[i] !== ',' && list[i] !== ')' && list[i] !== '(') value += list[i++];
      if (list[i] === '(' || list[i] === ')') throw new Error(`unexpected ${list[i]} in raw value`);
    }
    out.push([head[1], head[2], value]);
    if (i < list.length) {
      if (list[i] !== ',') throw new Error(`expected comma at ${i}`);
      i++;
    }
  }
  return out;
}

/**
 * What Postgres LIKE does with an escaped pattern: unescape to the literal
 * text. PostgREST turns an unescaped `*` into `%` before Postgres sees it,
 * so `*` is modelled as a wildcard and excluded from literal round-trips.
 */
const likeLiteral = (pattern: string) => pattern.slice(1, -1).replace(/\\(.)/g, '$1');
const hasStar = (term: string) => term.includes('*');

const INPUTS = [
  'Hansen, Jens', 'Ørsted (Holding) A/S', "O'Brien", 'Firma "Nord" ApS', 'Æble Ø Å', '100% gratis', 'snake_case',
  'C:\\temp\\x', 'a'.repeat(500), '   ', '', 'flere ord her', '+45 12 34 56 78', 'bo@firma.dk', 'a),id.neq.0',
  'x"),company_id.neq.0,name.ilike.("', '\\', '"', '*', '.', ':',
];

for (const [label, lib] of [['src/lib', app], ['_shared', edge]] as const) {
  describe(`postgrestFilter (${label})`, () => {
    it('keeps every input inside one value per column, recovered literally', () => {
      for (const input of INPUTS) {
        const term = lib.searchTerm(input);
        if (term === null) { expect(input.trim()).toBe(''); continue; }
        if (hasStar(term)) continue;
        const conditions = parseOrList(lib.orIlike(['name', 'email', 'company_name'], term));
        expect(conditions.map((c) => c[0])).toEqual(['name', 'email', 'company_name']);
        for (const [, op, value] of conditions) {
          expect(op).toBe('ilike');
          expect(likeLiteral(value)).toBe(term);
        }
      }
    });

    it('holds for random input (seeded)', () => {
      let seed = 1337;
      const rand = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
      const alphabet = ',.:()"\\%_*\' æøåÆØÅ@+-/abc019\t';
      for (let n = 0; n < 2000; n++) {
        const len = Math.floor(rand() * 30);
        const raw = Array.from({ length: len }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
        const term = lib.searchTerm(raw);
        if (term === null) continue;
        const conditions = parseOrList(lib.orIlike(['title', 'description'], term));
        expect(conditions).toHaveLength(2);
        if (!hasStar(term)) for (const [, , value] of conditions) expect(likeLiteral(value)).toBe(term);
      }
    });

    it('treats LIKE wildcards literally and trims/limits the term', () => {
      expect(lib.ilikeContains('100%_x')).toBe('%100\\%\\_x%');
      expect(lib.ilikeExact('Leads_2026')).toBe('Leads\\_2026');
      expect(lib.searchTerm('  Hansen  ')).toBe('Hansen');
      expect(lib.searchTerm(null)).toBeNull();
      expect(lib.searchTerm('x'.repeat(1000))).toHaveLength(lib.MAX_SEARCH_TERM_LENGTH);
      const emoji = lib.searchTerm('a'.repeat(199) + '😀😀')!;
      expect(Array.from(emoji)).toHaveLength(lib.MAX_SEARCH_TERM_LENGTH);
      expect(emoji.endsWith('😀')).toBe(true);
      expect(lib.searchTerm('   ')).toBeNull();
    });
  });
}

it('the app and edge copies stay identical', async () => {
  const { readFileSync } = await import('node:fs');
  const body = (p: string) => readFileSync(p, 'utf-8').split('\n').slice(3).join('\n');
  expect(body('src/lib/postgrestFilter.ts')).toBe(body('supabase/functions/_shared/postgrestFilter.ts'));
});

it('the raw interpolation this replaces does break the logic tree', () => {
  // Regression guard documenting the original defect.
  expect(() => parseOrList('name.ilike.%a),id.neq.0%,email.ilike.%a),id.neq.0%')).toThrow();
  expect(() => parseOrList('name.ilike.%Hansen, Jens%,email.ilike.%Hansen, Jens%')).toThrow();
});

it('no smart-assistant bulk action can fall back to an empty pattern', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('supabase/functions/smart-assistant/index.ts', 'utf-8');
  expect(src).not.toMatch(/searchTerm\([^)]*\) \?\? ""/);
  const bulk = src.match(/const q = searchTerm\(filter_search\);\n[^\n]*\n\s*if \(q === null\) return \{ success: false/g) ?? [];
  expect(bulk.length).toBe(6);
});
