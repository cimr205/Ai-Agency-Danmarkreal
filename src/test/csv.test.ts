import { describe, it, expect } from 'vitest';
import { parseDelimited, mapCsvHeaders } from '@/lib/csv';

describe('csv', () => {
  it('keeps commas, quotes and line breaks inside quoted fields', () => {
    expect(parseDelimited('name,email,notes\r\n"Jensen, Peter",p@example.test,"says ""hi""\nagain"')).toEqual([
      ['name', 'email', 'notes'],
      ['Jensen, Peter', 'p@example.test', 'says "hi"\nagain'],
    ]);
  });

  it.each([';', '\t'])('detects %j as the separator', (d) => {
    expect(parseDelimited(`navn${d}email\nAda${d}a@example.test`)).toEqual([['navn', 'email'], ['Ada', 'a@example.test']]);
  });

  it('does not take company_name for the contact name', () => {
    const aliases = { name: ['name', 'navn'], email: ['email'], company_name: ['company', 'company_name'] };
    expect(mapCsvHeaders(['company_name', 'name', 'email'], aliases)).toEqual({ company_name: 'company_name', name: 'name', email: 'email' });
  });

  it('refuses a file with an unclosed quote instead of swallowing the rows', () => {
    expect(() => parseDelimited('name,email\n"Ada,a@example.test\nBo,b@example.test')).toThrow();
  });
});
