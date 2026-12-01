import { describe, expect, it } from 'vitest';
import {
  buildSearchQueries,
  containsWord,
  domainEmailVerdict,
  extractContactPersons,
  findRelevantPages,
  hasExcludedKeyword,
  isDirectoryResult,
  locationMatch,
  MAX_PAGES_PER_SITE,
  MAX_SEARCH_QUERIES,
  parseKeywords,
  toCrmLead,
} from '../../supabase/functions/_shared/leadDiscovery';

const variants = Array.from({ length: 18 }, (_, i) => `variant${i}`);
const dk = { countryName: 'Denmark', majorCities: ['København', 'Aarhus', 'Odense'] };

describe('buildSearchQueries', () => {
  it('never widens a city search to the rest of the country', () => {
    const queries = buildSearchQueries(variants, { ...dk, city: 'Randers' });
    expect(queries).toHaveLength(18);
    expect(queries.every((q) => q.includes('Randers'))).toBe(true);
    expect(queries.some((q) => /København|Aarhus|Odense/.test(q))).toBe(false);
  });

  it('limits the number of paid searches', () => {
    expect(buildSearchQueries(variants, dk)).toHaveLength(Math.min(MAX_SEARCH_QUERIES, 21));
    expect(buildSearchQueries(variants, dk, 5)).toHaveLength(5);
  });
});

describe('locationMatch', () => {
  it('tells a match, another city and an unknown address apart', () => {
    expect(locationMatch('Messingvej 1, 8940 Randers SV', 'randers')).toBe('match');
    expect(locationMatch('Vestergade 1, 8000 Aarhus C', 'Randers')).toBe('mismatch');
    expect(locationMatch('', 'Randers')).toBe('unknown');
    expect(locationMatch('Vestergade 1, 8000 Aarhus C', undefined)).toBe('unknown');
  });

  it('handles city names with æ, ø and å as whole words', () => {
    expect(containsWord('tandlæge i Århus', 'Århus')).toBe(true);
    expect(containsWord('Købmagergade', 'Køb')).toBe(false);
    expect(containsWord('Rødovre', 'Ødovre')).toBe(false);
  });
});

describe('isDirectoryResult', () => {
  it.each([
    ['https://www.krak.dk/vvs/firmaer', 'VVS firmaer'],
    ['https://www.jobindex.dk/virksomhed/1', 'VVS Centeret ApS'],
    ['https://dk.trustpilot.com/review/x.dk', 'X'],
    ['https://blog.dk/vvs', '10 bedste VVS-firmaer i Randers'],
    ['https://blog.dk/vvs', 'Top 10 bedste tømrere'],
    ['not a url', 'Firma ApS'],
  ])('rejects %s (%s)', (url, title) => expect(isDirectoryResult(url, title)).toBe(true));

  it.each([
    ['https://notkrak.dk/', 'Firma ApS'],
    ['https://netflix.com/', 'Netflix'],
    ['https://3x34.dk/', '3x34 Transport'],
    ['https://besttransport.dk/', 'Best Transport A/S'.replace('Best ', 'Best-')],
  ])('keeps %s (%s)', (url, title) => expect(isDirectoryResult(url, title)).toBe(false));
});

describe('excluded keywords and email status', () => {
  it('matches excluded keywords as whole words', () => {
    const keywords = parseKeywords('holding, vikar ,');
    expect(keywords).toEqual(['holding', 'vikar']);
    expect(hasExcludedKeyword(['Hansen Holding ApS'], keywords)).toBe(true);
    expect(hasExcludedKeyword(['Vikarbureauet', null], keywords)).toBe(false);
  });

  it('never calls an email verified because of its domain', () => {
    expect(domainEmailVerdict(true)).toBe('likely_valid');
    expect(domainEmailVerdict(false)).toBe('invalid');
  });
});

describe('findRelevantPages', () => {
  it('follows the site\'s own links in Danish and German, and nothing else', () => {
    const pages = findRelevantPages(`
      <a href="/ydelser">Ydelser</a>
      <a href="/kontakt-os?x=1#top">Kontakt</a>
      <a href="https://www.firma.dk/om-os/">Om os</a>
      <a href="/side-7"><span>Vores medarbejdere</span></a>
      <a href="/%C3%BCber-uns">Firma</a>
      <a href="/kontakt.pdf">Kontakt (PDF)</a>
      <a href="https://evil.example/kontakt">Kontakt</a>
      <a href="http://169.254.169.254/team">Team</a>
      <a href="mailto:info@firma.dk">Kontakt</a>
      <a href="/%E0%A4%A">Team</a>`, 'https://firma.dk/');
    expect(pages).toContain('https://firma.dk/kontakt-os');
    expect(pages).toContain('https://www.firma.dk/om-os');
    expect(pages).toContain('https://firma.dk/side-7');
    expect(pages).toContain('https://firma.dk/%C3%BCber-uns');
    expect(pages.some((p) => /pdf|evil|169\.254|mailto|ydelser/.test(p))).toBe(false);
  });

  it('has a page budget', () => {
    const html = Array.from({ length: 30 }, (_, i) => `<a href="/team/${i}">Team</a>`).join('');
    expect(findRelevantPages(html, 'https://firma.dk/')).toHaveLength(MAX_PAGES_PER_SITE - 1);
  });
});

describe('extractContactPersons', () => {
  const find = (html: string) => extractContactPersons(html, 'https://firma.dk/om-os').map((p) => `${p.name}: ${p.role}`);

  it('finds Danish, English and German titles, and names with special letters', () => {
    expect(find('<h3>Søren Ærø Ågård</h3><p>Adm. direktør</p>')).toEqual(['Søren Ærø Ågård: Adm. direktør']);
    expect(find('<p>J&oslash;rgen M&#248;ller, Indehaver</p>')).toEqual(['Jørgen Møller: Indehaver']);
    expect(find('<li>Geschäftsführer: Jürgen Groß</li>')).toEqual(['Jürgen Groß: Geschäftsführer']);
    expect(find('<div>Anna Smith - Managing Director</div>')).toEqual(['Anna Smith: Managing Director']);
  });

  it('keeps the source page', () => {
    expect(extractContactPersons('<p>Anna Smith, CEO</p>', 'https://firma.dk/team')[0].source_url).toBe('https://firma.dk/team');
  });

  it('never guesses: no title without a name next to it, and no default owner', () => {
    expect(find('<p>Vores CEO er stolt.</p><p>Læs mere om vores arbejde</p><h3>Anna Smith</h3><p>Kontorassistent</p>')).toEqual([]);
    expect(find('<h2>Vores Team</h2><p>Direktør Jens</p><h2>Kontakt Os</h2><p>Direktør</p>')).toEqual([]);
    expect(find('<p>founded by people in denmark</p>')).toEqual([]);
    expect(find('<script>"Anna Smith, CEO"</script><p>anna smith, ceo</p>')).toEqual([]);
    expect(find('<h3>Anna Smith</h3><p>Partnerskaber</p>')).toEqual([]);
  });
});

describe('toCrmLead', () => {
  const ctx = { companyId: 'company', userId: 'user' };

  it('uses the result id, so importing twice cannot create two leads', () => {
    const result = { id: 'result-1', company_name: 'Firma ApS' };
    expect(toCrmLead(result, ctx).id).toBe('result-1');
    expect(toCrmLead(result, ctx)).toEqual(toCrmLead(result, ctx));
  });

  it('keeps structured fields, and never sets the internal owner', () => {
    const lead = toCrmLead({
      id: 'r', company_name: 'Firma ApS', registration_number: '12345678', address: 'Vej 1', city: 'Randers',
      country: 'dk', phone: '+4512345678', source_url: 'https://firma.dk',
    }, ctx);
    expect(lead).toMatchObject({
      record_type: 'lead', company_id: 'company', vat_number: '12345678', address: 'Vej 1',
      city: 'Randers', country: 'dk', phone: '+4512345678',
    });
    expect(lead.notes).toContain('https://firma.dk');
    expect(lead).not.toHaveProperty('owner_id');
  });
});
