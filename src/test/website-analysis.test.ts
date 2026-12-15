import { describe, expect, it } from 'vitest';
import {
  cleanPageText,
  icpFromProfile,
  normalizeWebsite,
  offersFromProfile,
  parseMapLinks,
  parseProfileAnswer,
  pickPages,
  profileUserPrompt,
  sanitizeProfile,
  PROMPT_TEXT_LIMIT,
} from '../../supabase/functions/_shared/websiteAnalysis';

describe('normalizeWebsite', () => {
  it('accepts what people type and keeps only the site', () => {
    expect(normalizeWebsite('firma.dk')).toBe('https://firma.dk');
    expect(normalizeWebsite(' https://www.Firma.dk/om-os?x=1 ')).toBe('https://www.firma.dk');
    expect(normalizeWebsite('http://firma.dk')).toBe('http://firma.dk');
  });

  it('refuses private hosts, non-URLs and other schemes', () => {
    for (const bad of ['', 'localhost', 'http://127.0.0.1', 'http://192.168.1.2', 'ftp://firma.dk', 'firma dk', 'https://intranet', 'https://firma.dk:8443', null, 42]) {
      expect(normalizeWebsite(bad)).toBeNull();
    }
  });
});

describe('pickPages', () => {
  const site = 'https://firma.dk';

  it('puts the front page first and then the pages that say what they sell', () => {
    const pages = pickPages([
      'https://firma.dk/blog/nyhed-1',
      'https://firma.dk/kontakt',
      'https://www.firma.dk/ydelser/vinduespolering',
      'https://firma.dk/priser',
      'https://firma.dk/om-os',
      'https://firma.dk/cases/kunde-a',
    ], site, 5);
    expect(pages).toEqual([
      'https://firma.dk/',
      'https://firma.dk/ydelser/vinduespolering',
      'https://firma.dk/priser',
      'https://firma.dk/om-os',
      'https://firma.dk/cases/kunde-a',
    ]);
  });

  it('leaves out other sites, files, legal pages, carts, queries and duplicates', () => {
    const pages = pickPages([
      'https://andet.dk/ydelser',
      'https://firma.dk/brochure.pdf',
      'https://firma.dk/cookiepolitik',
      'https://firma.dk/privatlivspolitik',
      'https://firma.dk/kurv',
      'https://firma.dk/ydelser?side=2',
      'https://firma.dk/ydelser/',
      'https://firma.dk/ydelser#top',
      'mailto:info@firma.dk',
    ], site);
    expect(pages).toEqual(['https://firma.dk/', 'https://firma.dk/ydelser']);
  });

  it('never returns more than asked', () => {
    const many = Array.from({ length: 100 }, (_, i) => `https://firma.dk/ydelse-${i}`);
    expect(pickPages(many, site, 25)).toHaveLength(25);
  });
});

describe('parseMapLinks', () => {
  it('reads both v2 objects and plain strings', () => {
    expect(parseMapLinks({ success: true, links: [{ url: 'https://a.dk/x', title: 'X' }, 'https://a.dk/y', { title: 'no url' }] }))
      .toEqual(['https://a.dk/x', 'https://a.dk/y']);
    expect(parseMapLinks({ data: { links: ['https://a.dk/z'] } })).toEqual(['https://a.dk/z']);
    expect(parseMapLinks(null)).toEqual([]);
  });
});

describe('cleanPageText', () => {
  it('drops images and link targets and limits the length', () => {
    expect(cleanPageText('![logo](a.png) Se [vores ydelser](https://x.dk/y)\n\n\n\nmere')).toBe('Se vores ydelser\n\nmere');
    expect(cleanPageText('x'.repeat(10_000), 100)).toHaveLength(100);
  });
});

describe('profileUserPrompt', () => {
  it('includes the registry facts and stays within the text budget', () => {
    const pages = Array.from({ length: 20 }, (_, i) => ({ url: `https://firma.dk/${i}`, text: `${i}`.repeat(6000) }));
    const prompt = profileUserPrompt('https://firma.dk', pages, { name: 'Firma ApS', cvr: '12345678', industry: 'Rengøring' });
    expect(prompt).toContain('CVR 12345678');
    expect(prompt).toContain('branche: Rengøring');
    expect(prompt.length).toBeLessThan(PROMPT_TEXT_LIMIT + 3_000);
  });

  it('gives every page a share and drops menus and footers that repeat', () => {
    const menu = 'Forside\nYdelser\nKontakt os';
    const pages = [
      { url: 'https://firma.dk/', text: `${menu}\n${'Vi polerer vinduer. '.repeat(2000)}` },
      { url: 'https://firma.dk/priser', text: `${menu}\nPolering fra 499 kr.` },
    ];
    const prompt = profileUserPrompt('https://firma.dk', pages, null);
    expect(prompt).toContain('Polering fra 499 kr.');
    expect(prompt.match(/Kontakt os/g)).toHaveLength(1);
  });
});

describe('parseProfileAnswer', () => {
  const read = ['https://firma.dk/', 'https://firma.dk/ydelser'];
  const answer = {
    company_name: 'Firma ApS',
    one_liner: 'Vinduespolering for erhverv',
    description: 'Vi polerer vinduer for kontorer i København.',
    industry: 'Rengøring',
    services: [
      { name: 'Vinduespolering', description: 'Fast aftale hver måned', target_customers: 'Kontorer', price_note: 'Fra 499 kr.' },
      { name: 'vinduespolering', description: 'dublet' },
      { description: 'uden navn' },
    ],
    target_industries: ['Kontorer', 'Butikker', 'Kontorer'],
    target_company_size: { min_employees: 200, max_employees: '10' },
    target_regions: ['København'],
    target_roles: ['Facility manager'],
    pain_points: ['Beskidte vinduer skader indtrykket'],
    usp: ['Fast pris'],
    value_proposition: 'Rene vinduer uden besvær',
    tone: 'Venlig og uformel',
    language: 'DA',
    competitors: [],
    reference_customers: ['Kunde A'],
    sources: { services: ['https://firma.dk/ydelser/', 'https://opdigtet.dk/'], description: ['https://firma.dk/'] },
  };

  it('reads JSON in a code block, removes duplicates and fixes the size range', () => {
    const profile = parseProfileAnswer('Her er profilen:\n```json\n' + JSON.stringify(answer) + '\n```', read)!;
    expect(profile.services.map((s) => s.name)).toEqual(['Vinduespolering']);
    expect(profile.target_industries).toEqual(['Kontorer', 'Butikker']);
    expect(profile.target_company_size).toEqual({ min_employees: 10, max_employees: 200 });
    expect(profile.language).toBe('da');
  });

  it('keeps only sources that were actually read, and lists what is missing', () => {
    const profile = parseProfileAnswer(JSON.stringify(answer), read)!;
    expect(profile.sources).toEqual({ services: ['https://firma.dk/ydelser/'], description: ['https://firma.dk/'] });
    expect(profile.missing).toEqual(['competitors']);
  });

  it('gives null for broken JSON or an answer without substance', () => {
    expect(parseProfileAnswer('{"company_name": "Firma', read)).toBeNull();
    expect(parseProfileAnswer('Jeg kan ikke hjælpe', read)).toBeNull();
    expect(parseProfileAnswer(JSON.stringify({ company_name: 'Firma' }), read)).toBeNull();
  });

  it('limits what an edited profile may hold', () => {
    const profile = sanitizeProfile({ services: Array.from({ length: 20 }, (_, i) => ({ name: `Ydelse ${i}` })), description: 'x'.repeat(5000) }, read)!;
    expect(profile.services).toHaveLength(8);
    expect(profile.description).toHaveLength(2000);
    expect(sanitizeProfile([], read)).toBeNull();
  });
});

describe('applying the profile', () => {
  const profile = sanitizeProfile({
    one_liner: 'Vinduespolering for erhverv',
    value_proposition: 'Rene vinduer uden besvær',
    services: [{ name: 'Vinduespolering', description: 'Hver måned', target_customers: 'Kontorer', price_note: null }],
    target_industries: ['Kontorer'], target_roles: ['Facility manager'], pain_points: ['Snavs'],
    target_company_size: { min_employees: 10, max_employees: 200 }, language: 'da',
  }, [])!;

  it('suggests a default ICP from the target customers', () => {
    expect(icpFromProfile(profile)).toMatchObject({
      industry: ['Kontorer'], target_roles: ['Facility manager'], pain_points: ['Snavs'],
      desired_services: ['Vinduespolering'], min_employees: 10, max_employees: 200,
      preferred_languages: ['da'], is_default: true,
    });
  });

  it('turns services into draft offers that a person must approve', () => {
    expect(offersFromProfile(profile)).toEqual([
      { name: 'Vinduespolering', description: 'Hver måned', target_customers: 'Kontorer', not_included: '', price_note: null, status: 'draft' },
    ]);
  });
});
