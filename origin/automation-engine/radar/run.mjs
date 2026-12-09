// ORIGIN Trend Radar runner: collect public topics -> analyse with Ollama -> store + log every step.
// Never publishes anything. Runs once, or forever with --loop (for a 24/7 Railway service).
//
// Env:
//   RADAR_DB_URL        postgres URL for role origin_app (Railway service). Locally: omitted ->
//                       origin_app password from macOS keychain "origin-app-db-sunny-perception".
//   RADAR_TENANT        tenant id (required unless --dry-run)
//   OLLAMA_URL          default http://127.0.0.1:11434 (Railway: http://<ollama>.railway.internal:11434)
//   OLLAMA_TOKEN        optional bearer token if Ollama sits behind an auth proxy
//   RADAR_MODEL         default qwen3.5:4b
//   RADAR_INTERVAL_MIN  loop interval, default 30
//   RADAR_MAX_ANALYSES  max analyses per cycle, default 15
//   RADAR_NUM_THREAD    Ollama threads (set to the container's vCPU count on Railway)
//   RADAR_TIMEOUT_S     per-analysis timeout, default 180
// Flags: --once (default) | --loop | --dry-run (no DB; writes radar/out/dry-run.json)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SOURCES, PROMPT_VERSION, parseGoogleTrendsRss, normalizeHnItem, dedupeKey, buildPrompt, parseAnalysis, decide, relevanceHint } from './radar.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const LOOP = args.has('--loop');
const TENANT = process.env.RADAR_TENANT || (DRY ? 'dry_run' : null);
const OLLAMA = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODEL = process.env.RADAR_MODEL || 'qwen3.5:4b';
const INTERVAL = Math.max(5, Number(process.env.RADAR_INTERVAL_MIN || 30));
const MAX_ANALYSES = Math.max(1, Number(process.env.RADAR_MAX_ANALYSES || 15));
// In containers Ollama sees the host's cores (e.g. 48) instead of the vCPU quota; oversubscribed threads crawl.
const NUM_THREAD = Number(process.env.RADAR_NUM_THREAD || 0) || undefined;
const ANALYSE_TIMEOUT_MS = Math.max(30, Number(process.env.RADAR_TIMEOUT_S || 180)) * 1000;
const UA = 'origin-trend-radar/1.0';
const log = (...a) => console.log(new Date().toISOString(), ...a);
if (!TENANT) { console.error('RADAR_TENANT is required'); process.exit(2); }

async function getJson(url, ms = 20000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}
async function getText(url, ms = 20000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.text();
}

async function collect(source) {
  const s = SOURCES[source];
  if (s.kind === 'google_rss') return parseGoogleTrendsRss(await getText(s.url), source);
  if (s.kind === 'hn') {
    const ids = (await getJson(s.url)).slice(0, 30);
    const items = await Promise.all(ids.map((id) => getJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).catch(() => null)));
    return items.map(normalizeHnItem).filter(Boolean);
  }
  return [];
}

async function analyse(topic) {
  const p = buildPrompt(topic);
  const t0 = Date.now();
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.OLLAMA_TOKEN) headers.Authorization = `Bearer ${process.env.OLLAMA_TOKEN}`;
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', headers, signal: AbortSignal.timeout(ANALYSE_TIMEOUT_MS),
    body: JSON.stringify({ model: MODEL, stream: false, format: 'json', think: false,
      options: { temperature: 0.3, num_ctx: 4096, num_predict: 700, ...(NUM_THREAD ? { num_thread: NUM_THREAD } : {}) },
      messages: [{ role: 'system', content: p.system }, { role: 'user', content: p.user }] }),
  });
  if (!r.ok) throw new Error(`ollama HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const body = await r.json();
  const parsed = parseAnalysis(body?.message?.content);
  if (!parsed.ok) throw new Error(parsed.error);
  return { ...parsed.analysis, ...decide(parsed.analysis), latency_ms: Date.now() - t0 };
}

// ---------- storage
async function openDb() {
  if (DRY) return null;
  const pg = (await import('pg')).default;
  let cfg;
  if (process.env.RADAR_DB_URL) cfg = { connectionString: process.env.RADAR_DB_URL };
  else {
    const pw = execFileSync('security', ['find-generic-password', '-s', 'origin-app-db-sunny-perception', '-w'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    cfg = { host: 'roundhouse.proxy.rlwy.net', port: 17500, database: 'railway', user: 'origin_app', password: pw, ssl: { rejectUnauthorized: false } };
  }
  const c = new pg.Client({ ...cfg, connectionTimeoutMillis: 10000, application_name: 'origin-trend-radar' });
  await c.connect();
  // Every statement runs as origin_app under RLS for exactly one tenant.
  await c.query(`SELECT set_config('app.tenant_id', $1, false)`, [TENANT]);
  return c;
}

const dry = { topics: [], analyses: [], runs: [] };
async function runStart(c, stage, source) {
  if (!c) { dry.runs.push({ stage, source, status: 'running' }); return dry.runs.length; }
  return (await c.query(`INSERT INTO radar_runs (tenant_id, stage, source, status) VALUES ($1,$2,$3,'running') RETURNING id`, [TENANT, stage, source])).rows[0].id;
}
async function runEnd(c, id, status, itemsIn, itemsNew, detail) {
  if (!c) { Object.assign(dry.runs[id - 1], { status, itemsIn, itemsNew, detail }); return; }
  await c.query(`UPDATE radar_runs SET status=$2, items_in=$3, items_new=$4, detail=$5, finished_at=now() WHERE id=$1`,
    [id, status, itemsIn, itemsNew, detail?.slice(0, 500) ?? null]);
}
async function upsertTopic(c, t) {
  const key = dedupeKey(TENANT, t);
  if (!c) { const f = dry.topics.find((x) => x.key === key); if (f) return { id: f.id, isNew: false }; dry.topics.push({ ...t, key, id: dry.topics.length + 1 }); return { id: dry.topics.length, isNew: true }; }
  const r = await c.query(
    `INSERT INTO topic_signals (tenant_id, source, region, title, url, traffic_hint, raw, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (tenant_id, dedupe_key) DO UPDATE SET last_seen_at = now(), seen_count = topic_signals.seen_count + 1,
       traffic_hint = coalesce(EXCLUDED.traffic_hint, topic_signals.traffic_hint)
     RETURNING id, (xmax = 0) AS is_new`,
    [TENANT, t.source, t.region, t.title, t.url, t.traffic_hint, t.raw ?? {}, key]);
  return { id: r.rows[0].id, isNew: r.rows[0].is_new };
}
async function pendingTopics(c) {
  // Pending topics, B2B-looking headlines first (keyword hint only orders the queue).
  const rank = (rows) => rows.map((t) => ({ t, h: relevanceHint(t.title) + (t.region === 'DK' ? 1 : 0) })).sort((a, b) => b.h - a.h).slice(0, MAX_ANALYSES).map((x) => x.t);
  if (!c) return rank(dry.topics.filter((t) => !dry.analyses.some((a) => a.topic_id === t.id)));
  return rank((await c.query(
    `SELECT s.* FROM topic_signals s
      WHERE NOT EXISTS (SELECT 1 FROM topic_analyses a WHERE a.topic_id = s.id AND a.prompt_version = $1)
        AND s.last_seen_at > now() - interval '3 days'
      ORDER BY s.last_seen_at DESC LIMIT 300`, [PROMPT_VERSION])).rows);
}
async function saveAnalysis(c, topicId, a) {
  if (!c) { dry.analyses.push({ topic_id: topicId, model: `ollama/${MODEL}`, ...a }); return; }
  await c.query(
    `INSERT INTO topic_analyses (tenant_id, topic_id, prompt_version, model, b2b_relevance, viral_potential, brand_fit, risk,
       priority, decision, angle, hook_da, hook_en, outline, video_format, reasons, latency_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     ON CONFLICT (tenant_id, topic_id, prompt_version) DO NOTHING`,
    [TENANT, topicId, PROMPT_VERSION, `ollama/${MODEL}`, a.b2b_relevance, a.viral_potential, a.brand_fit, a.risk,
      a.priority, a.decision, a.angle, a.hook_da, a.hook_en, JSON.stringify(a.outline), a.video_format, a.reasons, a.latency_ms]);
}

// ---------- one cycle
export async function cycle() {
  const c = await openDb();
  try {
    for (const source of Object.keys(SOURCES)) {
      const id = await runStart(c, 'collect', source);
      try {
        const rows = await collect(source);
        let fresh = 0;
        for (const t of rows) if ((await upsertTopic(c, t)).isNew) fresh++;
        await runEnd(c, id, 'ok', rows.length, fresh, null);
        log('collect', source, `${rows.length} seen, ${fresh} new`);
      } catch (e) { await runEnd(c, id, 'error', 0, 0, String(e.message || e)); log('collect', source, 'ERROR', e.message); }
    }
    const todo = await pendingTopics(c);
    const id = await runStart(c, 'analyze', `ollama/${MODEL}`);
    let done = 0; const errors = [];
    for (const t of todo) {
      try { const a = await analyse(t); await saveAnalysis(c, t.id, a); done++; log('analyze', a.decision, a.priority, t.title); }
      catch (e) { errors.push(`${t.title.slice(0, 40)}: ${e.message}`); log('analyze ERROR', t.title, e.message); }
    }
    await runEnd(c, id, errors.length ? (done ? 'partial' : 'error') : 'ok', todo.length, done, errors.slice(0, 3).join(' | ') || null);
  } finally {
    if (c) await c.end().catch(() => {});
    if (DRY) { fs.mkdirSync(path.join(HERE, 'out'), { recursive: true }); fs.writeFileSync(path.join(HERE, 'out', 'dry-run.json'), JSON.stringify(dry, null, 2)); }
  }
}

// On a fresh Ollama (e.g. new Railway volume) the model is missing: pull it once, then carry on.
async function ensureModel() {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.OLLAMA_TOKEN) headers.Authorization = `Bearer ${process.env.OLLAMA_TOKEN}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const tags = await (await fetch(`${OLLAMA}/api/tags`, { headers, signal: AbortSignal.timeout(15000) })).json();
      if ((tags.models || []).some((m) => m.name === MODEL || m.model === MODEL)) { log('model ready', MODEL); return; }
      log('pulling model', MODEL, '(first start, can take several minutes)');
      const r = await fetch(`${OLLAMA}/api/pull`, { method: 'POST', headers, body: JSON.stringify({ model: MODEL, stream: false }), signal: AbortSignal.timeout(3600000) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || body.status !== 'success') throw new Error(`pull failed: HTTP ${r.status} ${JSON.stringify(body).slice(0, 160)}`);
      log('model pulled', MODEL); return;
    } catch (e) {
      log('ollama not ready', `attempt ${attempt}:`, e.message);
      await new Promise((r) => setTimeout(r, Math.min(60000, 5000 * attempt)));
    }
  }
}

if (LOOP) {
  log(`trend radar loop: every ${INTERVAL} min, tenant ${TENANT}, model ${MODEL}`);
  await ensureModel();
  for (;;) {
    try { await cycle(); } catch (e) { log('cycle ERROR', e.message); }
    await new Promise((r) => setTimeout(r, INTERVAL * 60000));
  }
} else {
  await cycle();
}
