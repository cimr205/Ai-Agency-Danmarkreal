import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts, supported, validateBrief, cues, buildAss, technicalQc, parseReview } from './brief.mjs';

const HTML = `<html><script type="application/ld+json">{"featureList": "CRM, HR-administration, Fakturering", "price": "499",
 "acceptedAnswer": { "@type": "Answer", "text": "Nej, du kan opsige når som helst. Ingen binding, ingen skjulte gebyrer." }}</script>
<h1>Mindre stack. Mere forretning.</h1><p>CRM, HR, fakturering, marketing og én AI-assistent — i samme system, samme kunderegistrering.</p>
<h3>CRM &amp; Salg</h3><p>Administrer leads, deals og kunderelationer. Følg salgsprocessen fra start til slut.</p>
<h3>Fakturering</h3><p>Opret fakturaer, track betalinger og få overblik over din økonomi.</p></html>`;
const facts = extractFacts(HTML);

const good = {
  buyer: 'Ejer af et dansk konsulenthus med 10 ansatte', problem: 'Leads og fakturaer ligger i forskellige værktøjer',
  why_it_matters: 'Tabte leads koster omsætning', feature: 'CRM & Salg',
  hooks: [{ text: 'Hvor mange leads tabte du i sidste uge?', why: 'a' }, { text: 'Otte værktøjer er syv for mange', why: 'b' }, { text: 'Dit CRM burde sende fakturaen', why: 'c' }],
  chosen_hook: 0,
  scenes: [
    { narration: 'Hvor mange leads tabte du i sidste uge, fordi de lå i den forkerte indbakke?', on_screen: 'Tabte leads?', visual: 'hero' },
    { narration: 'I AI Agency Danmark administrerer du leads, deals og kunderelationer ét sted.', on_screen: 'Ét CRM', visual: 'crm' },
    { narration: 'Og når aftalen er i hus, opretter du fakturaen og tracker betalingen i samme system.', on_screen: 'Faktura', visual: 'invoice' },
    { narration: 'Ingen binding, og du kan opsige når som helst.', on_screen: 'Ingen binding', visual: 'overview' },
  ],
  cta: 'Prøv det på aiagencydanmark.dk',
  claims: [
    { claim: 'leads, deals og kunderelationer ét sted', fact: 'Administrer leads, deals og kunderelationer' },
    { claim: 'faktura og betaling', fact: 'Opret fakturaer, track betalinger' },
    { claim: 'ingen binding', fact: 'Ingen binding, ingen skjulte gebyrer' },
  ],
  hypothesis: 'Ejere genkender følelsen af spredte værktøjer.',
};

test('extractFacts reads visible text, FAQ, features and price', () => {
  assert.ok(facts.includes('Mindre stack. Mere forretning.'));
  assert.ok(facts.some((f) => f.startsWith('Administrer leads')));
  assert.ok(facts.some((f) => f.includes('Ingen binding')));
  assert.ok(facts.some((f) => f.includes('Pris fra 499 kr')));
  assert.ok(facts.includes('CRM & Salg'));
});

test('supported() requires a real fragment from the facts', () => {
  assert.equal(supported('administrer leads, deals', facts), true);
  assert.equal(supported('automatisk lønkørsel med AI', facts), false);
  assert.equal(supported('CRM', facts), false); // too short to count as evidence
});

test('a good brief validates', () => {
  const v = validateBrief(JSON.stringify(good), facts);
  assert.deepEqual(v.errors, []);
  assert.ok(v.brief.est_seconds >= 15 && v.brief.est_seconds <= 35);
});

test('invented claims are rejected', () => {
  const bad = { ...good, claims: [...good.claims, { claim: 'sparer 10 timer om ugen', fact: 'Kunder sparer 10 timer om ugen' }] };
  const v = validateBrief(JSON.stringify(bad), facts);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('sparer 10 timer')));
});

test('too few hooks, wrong length and hype are rejected; junk is not "fixed up"', () => {
  assert.ok(validateBrief(JSON.stringify({ ...good, hooks: good.hooks.slice(0, 1) }), facts).errors.some((e) => e.includes('3 different hook')));
  assert.ok(validateBrief(JSON.stringify({ ...good, scenes: good.scenes.slice(0, 1) }), facts).errors.some((e) => e.includes('3-5 scenes')));
  const hype = { ...good, cta: 'Garanteret vækst på aiagencydanmark.dk' };
  assert.ok(validateBrief(JSON.stringify(hype), facts).errors.some((e) => e.includes('hype')));
  assert.equal(validateBrief('not json', facts).ok, false);
});

test('unknown visuals fall back to real page sections', () => {
  const v = validateBrief(JSON.stringify({ ...good, scenes: good.scenes.map((s) => ({ ...s, visual: 'dashboard_demo' })) }), facts);
  assert.equal(v.brief.scenes[0].visual, 'hero');
  assert.equal(v.brief.scenes[1].visual, 'overview');
});

test('cues cover the scene exactly and keep words in order', () => {
  const c = cues('en to tre fire fem seks syv otte ni', 2, 5);
  assert.equal(c[0].start, 2);
  assert.ok(Math.abs(c.at(-1).end - 5) < 1e-9);
  assert.equal(c.map((x) => x.text).join(' '), 'en to tre fire fem seks syv otte ni');
});

test('ASS has hook in first seconds, captions and CTA', () => {
  const ass = buildAss({ hook: 'Hvor mange leads tabte du?', scenes: [
    { kind: 'scene', index: 0, narration: 'Hvor mange leads tabte du i sidste uge', start: 0, end: 3 },
    { kind: 'scene', index: 1, narration: 'Ét CRM', on_screen: 'Ét CRM', start: 3, end: 5 },
    { kind: 'cta', index: 2, narration: 'Prøv det på aiagencydanmark.dk', start: 5, end: 7 },
  ] });
  assert.match(ass, /PlayResX: 1080/);
  assert.match(ass, /Dialogue: 2,0:00:00\.00,0:00:02\.80,Hook/);
  assert.match(ass, /,Cap,,0,0,0,,Hvor mange leads tabte/);
  assert.match(ass, /,Cta,.*aiagencydanmark\.dk/);
});

test('technical QC enforces TikTok format', () => {
  const ok = { vcodec: 'h264', acodec: 'aac', width: 1080, height: 1920, duration: 24, fps: 30, pix_fmt: 'yuv420p', lufs: -14.2, size: 8e6, black_start: 0, faststart: true };
  assert.deepEqual(technicalQc(ok), []);
  assert.equal(technicalQc({ ...ok, width: 1920, height: 1080 }).length, 1);
  assert.equal(technicalQc({ ...ok, duration: 50, acodec: undefined, faststart: false }).length, 3);
  assert.equal(technicalQc({ ...ok, lufs: -25 }).length, 1);
});

test('review: concrete problems become blocking feedback', () => {
  const r = parseReview(JSON.stringify({ hook_visible_first_second: false, captions_readable: true, text_overlaps_or_cut_off: true,
    unsupported_claims: ['sparer 10 timer'], issues: [{ severity: 'high', problem: 'CTA unclear', fix: 'Say the URL' }, { severity: 'low', problem: 'minor' }] }));
  assert.equal(r.ok, true);
  assert.equal(r.blocking.length, 4);
  assert.equal(parseReview(JSON.stringify({ hook_visible_first_second: true, issues: [] })).blocking.length, 0);
  assert.equal(parseReview('nope').ok, false);
});
