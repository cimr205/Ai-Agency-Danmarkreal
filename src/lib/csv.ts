/** CSV/TSV with quoted fields, doubled quotes and line breaks inside quotes. */
export function parseDelimited(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const header = clean.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
  const delimiter = [';', ',', '\t'].reduce((best, d) => header.split(d).length > header.split(best).length ? d : best, ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field.trim() === '') { quoted = true; field = ''; }
    else if (c === delimiter) { row.push(field.trim()); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim()); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (quoted) throw new Error('Unterminated quoted field in the CSV file');
  row.push(field.trim());
  rows.push(row);
  return rows.filter(r => r.some(v => v));
}

/** Header → field. Exact alias matches win before "contains". */
export function mapCsvHeaders(headers: string[], aliases: Record<string, string[]>): Record<string, string> {
  const map: Record<string, string> = {};
  const norm = (h: string) => h.trim().toLowerCase();
  for (const exact of [true, false]) {
    for (const h of headers) {
      if (map[h]) continue;
      const found = Object.entries(aliases).find(([field, keys]) =>
        !Object.values(map).includes(field) && keys.some(k => exact ? norm(h) === k : norm(h).includes(k)));
      if (found) map[h] = found[0];
    }
  }
  return map;
}
