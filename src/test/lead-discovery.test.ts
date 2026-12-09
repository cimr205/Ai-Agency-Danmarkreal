import { describe, expect, it } from 'vitest';
import {
  buildSearchQueries,
  containsWord,
  domainEmailVerdict,
  companyLinkedinUrl,
  extractPhoneNumbers,
  findDanishTowns,
  findEmails,
  findRelevantPages,
  hasExcludedKeyword,
  identityKeys,
  isDirectoryResult,
  isOwnEmail,
  isPlausiblePhone,
  locationMatch,
  MAX_PAGES_PER_SITE,
  MAX_SEARCH_QUERIES,
  mentionsSearch,
  minimumScore,
  parseKeywords,
  pickCompanyName,
  findWebsiteCvrs,
  scoreLead,
  toCrmLead,
  websiteLocationMatch,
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
      <a href="/side-7"><span>Kontakt os her</span></a>
      <a href="/medarbejdere">Vores medarbejdere</a>
      <a href="/team">Kontakt teamet</a>
      <a href="/om-os/ledelse">Ledelse</a>
      <a href="/about/people">People</a>
      <a href="/side-8">Mitarbeiter und Kontakt</a>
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
    expect(pages.some((p) => /pdf|evil|169\.254|mailto|ydelser|medarbejder|team|ledelse|people|side-8/.test(p))).toBe(false);
  });

  it.each([
    ['/kontakt', 'Steam-rens: kontakt'], ['/kontakt', 'Østeam kontakt'], ['/kontakt/dashboard', 'Kontakt'], ['/kontakt/keyboard', 'Kontakt'],
  ])('reads %s (%s), which only looks like a staff page', (path, label) => {
    expect(findRelevantPages(`<a href="${path}">${label}</a>`, 'https://firma.dk/')).toEqual([`https://firma.dk${path}`]);
  });

  it.each([
    '/om-os/team', '/om-os/teamet', '/kontakt/vores-team', '/om-os/vores_team', '/kontakt/medarbejderliste', '/kontaktpersoner',
    '/kontaktperson', '/om-os/stifterne', '/about/founders', '/about/board', '/about/board-members', '/about/boardmembers', '/about/our_board',
  ])('does not follow %s', (path) => {
    expect(findRelevantPages(`<a href="${path}">Kontakt</a>`, 'https://firma.dk/')).toEqual([]);
  });

  it('skips a combined contact and staff page, even if that loses its number', () => {
    expect(findRelevantPages('<a href="/kontakt">Kontakt og medarbejdere</a>', 'https://firma.dk/')).toEqual([]);
  });

  it('has a page budget', () => {
    const html = Array.from({ length: 30 }, (_, i) => `<a href="/kontakt/${i}">Kontakt</a>`).join('');
    expect(findRelevantPages(html, 'https://firma.dk/')).toHaveLength(MAX_PAGES_PER_SITE - 1);
  });
});

describe('toCrmLead', () => {
  const ctx = { companyId: 'company', userId: 'user' };

  it('uses the result id, so importing twice cannot create two leads', () => {
    const result = { id: 'result-1', company_name: 'Firma ApS' };
    expect(toCrmLead(result, ctx).id).toBe('result-1');
    expect(toCrmLead(result, ctx)).toEqual(toCrmLead(result, ctx));
  });

  it('never copies people, also not from older results that still have them', () => {
    const lead = toCrmLead({
      id: 'r', company_name: 'Firma ApS', contact_person_name: 'TEST Person', contact_role: 'Direktør',
      linkedin_url: 'https://www.linkedin.com/in/test-person', company_linkedin: 'https://www.linkedin.com/company/firma',
      metadata: { website_people: [{ name: 'TEST Person' }] },
    } as Parameters<typeof toCrmLead>[0], ctx);
    expect(lead.name).toBe('Firma ApS');
    expect(lead.tags).toEqual(['lead-gen']);
    expect(JSON.stringify(lead)).not.toMatch(/TEST Person|test-person|Direktør/);
    expect(lead.notes).toContain('linkedin.com/company/firma');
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

describe('extractPhoneNumbers', () => {
  const dk = (html: string) => extractPhoneNumbers(html, 'dk');

  it('keeps all 8 digits of a Danish number (the live baseline cut off the last pair)', () => {
    for (const text of ['+45 20 74 51 22', '+4520745122', '0045 20 74 51 22', '+45 2074 5122', '(+45) 20745122']) {
      expect(dk(`<p>${text}</p>`)).toEqual(['+4520745122']);
    }
    expect(dk('<p>+45 20 74 51 22 86 12 34 56</p>')).not.toContain('+452074512286');
    expect(dk('<p>+45 20 74 51</p><p>22 00</p>')).toEqual([]);
  });

  it('finds labelled Danish numbers and tel: links', () => {
    expect(dk('<p>Tlf. 86 12 34 56</p>')).toEqual(['+4586123456']);
    expect(dk('<p>Ring til os på: 86123456</p>')).toEqual(['+4586123456']);
    expect(dk('<a href="tel:86%2012%2034%2056">Ring</a>')).toEqual(['+4586123456']);
  });

  it('never returns a CVR or P-number, even when it is also presented as a phone number', () => {
    expect(dk('VVS i Aarhus. CVR 12345678. Ring 86 12 34 56')).toEqual(['+4586123456']);
    expect(dk('<p>CVR-nr.: DK 34 08 87 21</p>')).toEqual([]);
    expect(dk('<p>CVR: 34088721</p><a href="tel:34088721">x</a>')).toEqual([]);
    expect(dk('<p>P-nummer 1004546494, pris 34088721</p>')).toEqual([]);
  });

  it('never builds a number from two lines', () => {
    expect(dk('<p>Tlf. 86 12 34</p><p>56 Kunder</p>')).toEqual([]);
    expect(dk('<p>Tlf. 86 12</p><p>34 56</p>')).toEqual([]);
    expect(dk('<p>+45 86 12</p><p>34 56</p>')).toEqual([]);
    expect(dk('<dt>Telefon</dt><dd>86&nbsp;12&nbsp;34&nbsp;56</dd>')).toEqual(['+4586123456']);
  });

  it('does not mistake the end of a word for a registration label', () => {
    for (const text of ['WhatsApp:', 'Hjælp', 'Kundeservice Odense', 'Se', 'Se:']) {
      expect(dk(`<p>${text} +45 20 74 51 22</p>`)).toEqual(['+4520745122']);
    }
    expect(extractPhoneNumbers('<p>WhatsApp +49 30 1234567</p>', 'de')).toEqual(['+49301234567']);
    expect(dk('<p>SE-nr. +45 34 08 87 21</p><p>P-nummer: +45 34 08 87 22</p><p>CVR +45 34 08 87 23</p>')).toEqual([]);
  });

  it('rejects a registration number whose label is on the line above', () => {
    const tel = '<a href="tel:34088721">x</a>';
    expect(dk(`<p>CVR</p><p>34088721</p>${tel}`)).toEqual([]);
    expect(dk(`<dl><dt>CVR-nr.</dt><dd>34 08 87 21</dd></dl>${tel}`)).toEqual([]);
    expect(dk(`<table><tr><td>CVR:</td><td>34088721</td></tr></table>${tel}`)).toEqual([]);
    expect(dk('<p>CVR: 34088721</p><p>Tlf. 86 12 34 56</p>')).toEqual(['+4586123456']);
    expect(dk('<p>CVR</p><p>Tlf. 86 12 34 56</p>')).toEqual(['+4586123456']);
  });

  it('rejects fax numbers, but keeps the phone number next to them', () => {
    expect(dk('<p>Fax: +45 86 12 34 56</p><dt>Telefax</dt><dd>+45 86 12 34 57</dd>')).toEqual([]);
    expect(dk('<p>Fax: 86 12 34 56</p><a href="tel:86123456">x</a>')).toEqual([]);
    expect(dk('<p>Tlf. 86 12 34 50 Fax: 86 12 34 51</p>')).toEqual(['+4586123450']);
  });

  it('reads the short Danish labels', () => {
    expect(dk('<p>Tlf.nr. 86 12 34 56</p>')).toEqual(['+4586123456']);
    expect(dk('<p>T: 86 12 34 56</p>')).toEqual(['+4586123456']);
    expect(dk('<p>Budget: 86 12 34 56</p>')).toEqual([]);
  });

  it('does not treat 8 unmarked digits as Danish in other countries', () => {
    expect(extractPhoneNumbers('<p>Tlf. 22 33 44 55</p><a href="tel:22334455">x</a>', 'no')).toEqual([]);
    expect(extractPhoneNumbers('<p>+47 22 33 44 55</p>', 'no')).toEqual(['+4722334455']);
  });

  it.each(['+45207451', '+00000000', '+4555555555', '+45555555', '+4512345678'])('rejects %s', (n) => {
    expect(isPlausiblePhone(n)).toBe(false);
  });
});

describe('what a website says about its company', () => {
  it('uses the company name instead of the page title', () => {
    expect(pickCompanyName('<footer>© 2026 Eksempel VVS ApS</footer>', 'Forside', 'x.dk')).toBe('Eksempel VVS ApS');
    expect(pickCompanyName('<meta property="og:site_name" content="Eksempel &amp; Søn">', 'Kontakt', 'x.dk')).toBe('Eksempel & Søn');
    expect(pickCompanyName('', 'Kontakt Nord', 'nord.dk')).toBe('nord.dk');
    expect(pickCompanyName('', 'Eksempel VVS', 'x.dk')).toBe('Eksempel VVS');
  });

  it('never takes a client\'s name from a testimonial, and keeps the part of a title that fits the domain', () => {
    const testimonials = '<h2>Det siger vores kunder</h2><p>Copenhagen United ApS</p><p>Mira byggeprodukter A/S</p><footer>CVR: 15915641</footer>';
    expect(pickCompanyName(testimonials, 'Revision | Regnskab | Rådgivning', 'ck.dk')).toBe('Revision | Regnskab | Rådgivning');
    const own = '<p>Kathrine fra HP Ejendomsservice ApS</p><footer>Revisor Stefan Larsen ApS · CVR-nummer: 43641840</footer>';
    expect(pickCompanyName(own, 'Revisor K&#248;benhavn - Revisor Stefan Larsen ApS', 'revisorstefanlarsen.dk')).toBe('Revisor Stefan Larsen ApS');
    expect(pickCompanyName('', 'Velkommen - RevisionsFirmaet Edelbo & Lund-Larsen', 'lund-larsen.dk')).toBe('RevisionsFirmaet Edelbo & Lund-Larsen');
  });

  it('reads the CVR numbers a website prints, at most two, never other numbers', () => {
    expect(findWebsiteCvrs('<footer>CVR: 15915641</footer>')).toEqual(['15915641']);
    expect(findWebsiteCvrs('<p>CVR-Nr.:  35 48 61 78</p><p>CVR-Nr.:  32 32 72 49</p><p>CVR 11111111</p>')).toEqual(['35486178', '32327249']);
    expect(findWebsiteCvrs('<p>Moms nr. DK-12345678</p>')).toEqual(['12345678']);
    expect(findWebsiteCvrs('<p>Tlf. 33 32 00 00</p><p>EAN 5790000000000</p><p>CVR 1234567</p>')).toEqual([]);
  });

  it('treats public authorities as no company\'s own website', () => {
    expect(isDirectoryResult('https://www.minskat.dk/revisor', 'Torsten Rasmussen revisor')).toBe(true);
    expect(isDirectoryResult('https://skat.dk/erhverv', 'Erhverv')).toBe(true);
  });

  it('reads towns only from addresses, not years or counts', () => {
    const towns = findDanishTowns('<p>Testvej 5A</p><p>8920 Randers NV</p><p>Copyright 2026 Firma</p><p>4000 Kunder</p>');
    expect(towns).toEqual(['Randers NV']);
    expect(websiteLocationMatch(towns, 'Randers')).toBe('match');
    expect(websiteLocationMatch(['Odense C'], 'Randers')).toBe('mismatch');
    expect(websiteLocationMatch([], 'Randers')).toBe('unknown');
    expect(websiteLocationMatch(['Århus C'], 'Aarhus')).toBe('match');
    expect(locationMatch('Vestergade 1, 8000 Aarhus C', 'Århus')).toBe('match');
    // Could be a branch or a partner, so it is not clearly elsewhere.
    expect(websiteLocationMatch(['Odense C', 'Vejle'], 'Randers')).toBe('unknown');
  });

  it('rejects pages that never mention the search, but not short ones', () => {
    const football = `<p>${'Randers FC live scores and results. '.repeat(10)}</p>`;
    expect(mentionsSearch(football, ['VVS'], 'Randers')).toBe(false);
    expect(mentionsSearch(`${football}<p>VVS-installatør</p>`, ['VVS'], 'Randers')).toBe(true);
    expect(mentionsSearch('<p>Loading</p>', ['VVS'], 'Randers')).toBe(true);
  });

  it('rejects template addresses and other companies\' emails', () => {
    expect(isOwnEmail('info@firma.dk', 'firma.dk')).toBe(true);
    expect(isOwnEmail('firma@mail.dk', 'firma.dk')).toBe(true);
    expect(isOwnEmail('info@webbureau.dk', 'firma.dk')).toBe(false);
    expect(isOwnEmail('eksempel@email.com', 'firma.dk')).toBe(false);
  });

  it('blocks the sites seen in the baseline', () => {
    expect(isDirectoryResult('https://lb.kompass.com/x', 'Firma')).toBe(true);
    expect(isDirectoryResult('https://www.starofservice.dk/', 'VVS')).toBe(true);
  });
});

describe('duplicates and imported emails', () => {
  it('matches on domain, email, phone and CVR, but never on shared mail domains', () => {
    const site = identityKeys({ website: 'https://www.Firma.dk/kontakt', phone: '86 12 34 56' });
    expect(site).toEqual(['domain:firma.dk', 'phone:+4586123456']);
    expect(identityKeys({ email: 'info@firma.dk' })).toContain('domain:firma.dk');
    expect(identityKeys({ email: 'firma@gmail.com' })).toEqual(['email:firma@gmail.com']);
    expect(identityKeys({ cvr: 'DK 34 08 87 21' })).toEqual(identityKeys({ cvr: '34088721' }));
    expect(identityKeys({ email: 'noemail-1@placeholder.local' })).toEqual([]);
  });

  it('does not identify a company by a host that many companies share', () => {
    for (const host of ['facebook.com', 'www.instagram.com', 'da-dk.facebook.com', 'sites.google.com', 'linktr.ee', 'krak.dk']) {
      expect(identityKeys({ website: `https://${host}/firma-a` })).toEqual([]);
    }
    expect(identityKeys({ website: 'https://firma-a.wixsite.com/site' })).not.toEqual(
      identityKeys({ website: 'https://firma-b.wixsite.com/site' }),
    );
  });

  it('never imports an invented or failed email', () => {
    const ctx = { companyId: 'c', userId: 'u' };
    expect(toCrmLead({ id: 'r' }, ctx).email).toBe('');
    expect(toCrmLead({ id: 'r', business_email: 'a@b.dk', email_status: 'invalid' }, ctx).email).toBe('');
    expect(toCrmLead({ id: 'r', business_email: 'a@b.dk', email_status: 'likely_valid' }, ctx).email).toBe('a@b.dk');
  });
});

describe('company data only', () => {
  it('finds a company\'s LinkedIn page, but never a person\'s profile', () => {
    expect(companyLinkedinUrl('<a href="https://www.linkedin.com/in/test-person">x</a>')).toBeNull();
    expect(companyLinkedinUrl('<a href="https://dk.linkedin.com/in/test"></a><a href="https://www.linkedin.com/company/firma-a/">x</a>'))
      .toBe('https://www.linkedin.com/company/firma-a');
  });

  it('gives no points for people', () => {
    const company = { website: 'https://firma.dk', phone: '+4586123456' };
    expect(scoreLead({ ...company, contact_person_name: 'TEST Person', contact_role: 'CEO', linkedin_url: 'https://www.linkedin.com/in/test' }))
      .toBe(scoreLead(company));
    expect(scoreLead({ ...company, company_linkedin: 'https://www.linkedin.com/company/firma' })).toBe(scoreLead(company) + 5);
  });

  it('gives the same points for a named person\'s email as for a generic one', () => {
    for (const email_status of ['verified', 'likely_valid']) {
      expect(scoreLead({ email_status, email_type: 'personal' })).toBe(scoreLead({ email_status, email_type: 'generic' }));
    }
  });

  it('never cuts a company link short, because that can point to another company', () => {
    const link = (url: string) => companyLinkedinUrl(`<a href="${url}">x</a>`);
    expect(link('https://www.linkedin.com/company/firma-%C3%A6/about?x=1')).toBe('https://www.linkedin.com/company/firma-%C3%A6');
    expect(link('https://dk.linkedin.com/company/firma')).toBe('https://dk.linkedin.com/company/firma');
    expect(link('https://www.linkedin.com/company/firma-æ/')).toBe('https://www.linkedin.com/company/firma-æ');
    for (const bad of ['firma-%C3', 'firma-%', 'firma&aelig;', 'firma%2Fanden', '']) {
      expect(link(`https://www.linkedin.com/company/${bad}`)).toBeNull();
    }
    expect(link('https://evil.dk/linkedin.com/company/firma')).toBeNull();
    expect(link('https://www.linkedin.com.evil.dk/company/firma')).toBeNull();
  });

  it('does not lose a company that only passed because of a name', () => {
    // A website alone gives 7 points. A name and title used to add 15, and the limit was 15.
    for (const company of [{ website: 'https://firma.dk' }, { phone: '+4586123456' }, { email_status: 'likely_valid' }]) {
      expect(scoreLead(company)).toBeGreaterThanOrEqual(minimumScore(undefined, false));
    }
  });

  it('keeps the old limit for off-topic pages, and always uses the limit the user chose', () => {
    expect(minimumScore(undefined, true)).toBe(15);
    expect(minimumScore(0, false)).toBe(minimumScore(undefined, false));
    expect(minimumScore(60, false)).toBe(60);
    expect(minimumScore(60, true)).toBe(60);
    expect(minimumScore('60', false)).toBe(minimumScore(undefined, false));
  });
});

describe('findEmails', () => {
  it('finds addresses in a page', () => {
    expect(findEmails('<a href="mailto:info@firma.dk">Skriv</a> eller kontakt:Jens.Hansen@revision-kbh.co.uk.'))
      .toEqual(['info@firma.dk', 'Jens.Hansen@revision-kbh.co.uk']);
  });

  it('stays fast on an inline base64 image', () => {
    const page = `<img src="data:image/png;base64,${'iVBORw0KGgoAAAANSUhEUgAAA'.repeat(8_000)}"> info@firma.dk`;
    const started = performance.now();
    expect(findEmails(page)).toEqual(['info@firma.dk']);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
