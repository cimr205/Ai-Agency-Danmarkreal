import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGoogleTrendsRss, normalizeHnItem, dedupeKey, buildPrompt, parseAnalysis, decide, relevanceHint } from './radar.mjs';

const RSS = `<rss><channel><title>Daily Search Trends</title>
<item><title>finanslov 2027</title><ht:approx_traffic>200+</ht:approx_traffic><link>https://trends.google.com/x</link>
<pubDate>Sun, 29 Nov 2026 07:00:00 +0100</pubDate><ht:news_item><ht:news_item_title><![CDATA[Regeringen &amp; SMV'er]]></ht:news_item_title><ht:news_item_url>https://news.example/a</ht:news_item_url></ht:news_item></item>
<item><title>datacenter</title><ht:approx_traffic>100+</ht:approx_traffic></item></channel></rss>`;

test('parses Google Trends RSS items with traffic and news', () => {
  const rows = parseGoogleTrendsRss(RSS, 'google_trends_dk');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, 'finanslov 2027');
  assert.equal(rows[0].traffic_hint, '200+');
  assert.equal(rows[0].url, 'https://news.example/a');
  assert.deepEqual(rows[0].raw.news, ["Regeringen & SMV'er"]);
  assert.equal(rows[0].region, 'DK');
});

test('HN: keeps stories, drops jobs/dead', () => {
  assert.equal(normalizeHnItem({ id: 1, type: 'job', title: 'x' }), null);
  assert.equal(normalizeHnItem({ id: 2, type: 'story', title: 'x', dead: true }), null);
  const r = normalizeHnItem({ id: 3, type: 'story', title: 'AI agents for SMBs', score: 120, descendants: 40 });
  assert.equal(r.url, 'https://news.ycombinator.com/item?id=3');
  assert.match(r.traffic_hint, /120 points/);
});

test('dedupe key is stable across case and punctuation', () => {
  const a = dedupeKey('t', { source: 's', title: 'AI i Små Virksomheder!' });
  const b = dedupeKey('t', { source: 's', title: 'ai i små  virksomheder' });
  assert.equal(a, b);
});

test('prompt forbids invented facts and asks for JSON only', () => {
  const p = buildPrompt({ title: 'x', source: 'google_trends_dk', region: 'DK' });
  assert.match(p.system, /Never invent statistics/);
  assert.match(p.system, /ONE JSON object/);
  assert.match(p.system, /Risk scale/);
  assert.match(p.user, /hook_da/);
  assert.match(p.user, /hook_en/);
});

test('parseAnalysis accepts JSON wrapped in prose and clamps text', () => {
  const r = parseAnalysis('Sure!\n{"b2b_relevance":8,"viral_potential":"7.5","brand_fit":9,"risk":1,"angle":"a","hook_da":"h","hook_en":"e","outline":["1","2"],"reasons":["r"]} thanks');
  assert.equal(r.ok, true);
  assert.equal(r.analysis.viral_potential, 7.5);
  assert.deepEqual(r.analysis.outline, ['1', '2']);
});

test('parseAnalysis rejects missing or out-of-range scores', () => {
  assert.equal(parseAnalysis('no json').ok, false);
  assert.equal(parseAnalysis('{"b2b_relevance":8}').ok, false);
  assert.equal(parseAnalysis('{"b2b_relevance":11,"viral_potential":5,"brand_fit":5,"risk":1}').ok, false);
});

test('decide: pursue needs priority >= 7 and low risk', () => {
  assert.deepEqual(decide({ b2b_relevance: 9, viral_potential: 8, brand_fit: 9, risk: 1 }), { priority: 8.7, decision: 'pursue' });
  assert.equal(decide({ b2b_relevance: 9, viral_potential: 9, brand_fit: 9, risk: 6 }).decision, 'watch');
  assert.equal(decide({ b2b_relevance: 6, viral_potential: 5, brand_fit: 6, risk: 2 }).decision, 'watch');
  assert.equal(decide({ b2b_relevance: 2, viral_potential: 6, brand_fit: 1, risk: 1 }).decision, 'skip');
  assert.equal(decide({ b2b_relevance: 9, viral_potential: 9, brand_fit: 9, risk: 9 }).decision, 'skip');
});

test('Google News RSS items parse (title + link, no traffic)', () => {
  const xml = '<rss><channel><title>x</title><item><title>SMV&apos;er investerer i AI - Børsen</title><link>https://news.google.com/rss/articles/abc</link><pubDate>Sun, 29 Nov 2026 08:00:00 GMT</pubDate></item></channel></rss>';
  const rows = parseGoogleTrendsRss(xml, 'dk_borsen');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].url, 'https://news.google.com/rss/articles/abc');
  assert.equal(rows[0].region, 'DK');
  assert.equal(rows[0].traffic_hint, null);
});

test('relevanceHint ranks B2B headlines above sport/celebrity', () => {
  assert.ok(relevanceHint('SMV\'er bruger AI til fakturering') > relevanceHint('alex ferguson'));
  assert.ok(relevanceHint('Small business owners adopt CRM automation') > relevanceHint('dallas weather'));
  assert.equal(relevanceHint('xabi alonso'), 0);
});
