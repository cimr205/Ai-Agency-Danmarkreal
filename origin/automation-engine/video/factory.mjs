// ORIGIN Video Factory worker: Trend Radar "pursue" idea -> brief -> real website footage -> Danish voice
// -> subtitles -> 1080x1920 H.264/AAC MP4 -> technical QC -> independent frame review (max 3 iterations)
// -> stored in Postgres with status 'review' for a human. NEVER publishes anything.
//
// Env:
//   FACTORY_DB_URL / RADAR_DB_URL   postgres URL for role origin_app (required unless --local)
//   FACTORY_TENANT / RADAR_TENANT   tenant id
//   OLLAMA_URL, RADAR_MODEL (default qwen3.5:4b), RADAR_NUM_THREAD
//   FACTORY_MAX_PER_DAY   default 2       FACTORY_INTERVAL_MIN  default 20
//   FACTORY_PAUSED=1      stop picking up new work (running job finishes)
//   SITE_URL              default https://www.aiagencydanmark.dk/da
//   PIPER_VOICE           path to the .onnx voice (Dockerfile downloads one)
// Flags: --loop | --once | --local <brief.json> (no DB/Ollama: render a given brief to out/, for development)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { BRIEF_VERSION, VISUALS, extractFacts, buildBriefPrompt, validateBrief, buildAss, technicalQc, buildReviewPrompt, parseReview } from './brief.mjs';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const LOOP = argv.includes('--loop');
const LOCAL = argv.includes('--local') ? argv[argv.indexOf('--local') + 1] : null;
const TENANT = process.env.FACTORY_TENANT || process.env.RADAR_TENANT || (LOCAL ? 'local' : null);
const DB_URL = process.env.FACTORY_DB_URL || process.env.RADAR_DB_URL;
const OLLAMA = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODEL = process.env.RADAR_MODEL || 'qwen3.5:4b';
const NUM_THREAD = Number(process.env.RADAR_NUM_THREAD || 0) || undefined;
const MAX_PER_DAY = Math.max(0, Number(process.env.FACTORY_MAX_PER_DAY ?? 2));
const INTERVAL = Math.max(5, Number(process.env.FACTORY_INTERVAL_MIN || 20));
const SITE = process.env.SITE_URL || 'https://www.aiagencydanmark.dk/da';
const VOICE = process.env.PIPER_VOICE || '/opt/voices/da_DK-talesyntese-medium.onnx';
const VOICE_ID = `piper/${path.basename(VOICE, '.onnx')}`;
// Why a video may not be published yet. Cleared only when every asset's commercial rights are verified.
const PUBLISH_BLOCK = 'Stemme: Piper da_DK-talesyntese er finetunet fra den engelske "lessac"-stemme, hvis datasæt har en forskningslicens. Kommerciel brugsret er ikke verificeret. Skift til egen stemme eller licenseret stemme før publicering.';
const FONT = process.env.FACTORY_FONT || 'Inter';
const log = (...a) => console.log(new Date().toISOString(), ...a);
if (!TENANT) { console.error('FACTORY_TENANT/RADAR_TENANT required'); process.exit(2); }

// ---------------------------------------------------------------- model
async function chat(system, user, { images, numCtx = 4096, timeoutS = 300 } = {}) {
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutS * 1000),
    body: JSON.stringify({ model: MODEL, stream: false, format: 'json', think: false,
      options: { temperature: 0.5, num_ctx: numCtx, num_predict: 1200, ...(NUM_THREAD ? { num_thread: NUM_THREAD } : {}) },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user, ...(images ? { images } : {}) }] }),
  });
  if (!r.ok) throw new Error(`ollama HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return (await r.json())?.message?.content ?? '';
}

async function makeBrief(idea, facts, feedback) {
  let fb = [...feedback], last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const p = buildBriefPrompt(idea, facts, fb);
    const v = validateBrief(await chat(p.system, p.user, { numCtx: 8192 }), facts);
    if (v.ok) return v.brief;
    last = v; fb = [...feedback, ...v.errors]; log('brief rejected', attempt, v.errors.join(' | '));
  }
  throw new Error(`no valid brief after 3 attempts: ${last.errors.join(' | ').slice(0, 300)}`);
}

// ---------------------------------------------------------------- capture (real public website)
async function capture(dir) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 432, height: 768 }, deviceScaleFactor: 2.5, locale: 'da-DK', userAgent: undefined });
    await page.goto(SITE, { waitUntil: 'networkidle', timeout: 60000 });
    // Cookie banner: always choose the privacy-preserving option if one is shown.
    for (const re of [/afvis/i, /kun nødvendige/i, /reject/i, /decline/i]) {
      const b = page.getByRole('button', { name: re }).first();
      if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); break; }
    }
    const html = await page.content();
    // Scroll through once so lazy content and reveal animations render, then back to top.
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < h; y += 300) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(120); }
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(500);
    const anchors = {};
    for (const [k, v] of Object.entries(VISUALS)) {
      const loc = page.getByText(v.anchor, { exact: false }).first();
      const box = await loc.boundingBox().catch(() => null);
      const y = box ? box.y + (await page.evaluate(() => window.scrollY)) : null;
      anchors[k] = y === null ? null : Math.round(y * 2.5);
    }
    const full = path.join(dir, 'full.png');
    await page.screenshot({ path: full, fullPage: true });
    const logo = await page.request.get(new URL('/pwa-512x512.png', SITE).toString()).catch(() => null);
    if (logo?.ok()) fs.writeFileSync(path.join(dir, 'logo.png'), await logo.body());
    const fullH = await page.evaluate(() => document.documentElement.scrollHeight * 2.5);
    return { html, anchors, full, fullH: Math.round(fullH), hasLogo: fs.existsSync(path.join(dir, 'logo.png')) };
  } finally { await browser.close(); }
}

// ---------------------------------------------------------------- voice + render
async function tts(text, out) {
  await run('python3', ['-m', 'piper', '-m', VOICE, '--length-scale', '0.97', '--sentence-silence', '0.15', '-f', out, '--', text], { timeout: 120000 });
  return probeDuration(out);
}
async function probeDuration(f) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]);
  return Number(stdout.trim());
}
const ff = (args, timeout = 600000) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout, maxBuffer: 64 * 1024 * 1024 });

async function render(brief, cap, dir, version) {
  const hook = brief.hooks[brief.chosen_hook]?.text;
  const scenes = brief.scenes.map((s, i) => ({ ...s, index: i, kind: 'scene' }));
  scenes.push({ kind: 'cta', index: scenes.length, narration: brief.cta, visual: null });
  let t = 0; const segs = [], wavs = [];
  for (const sc of scenes) {
    const wav = path.join(dir, `v${version}_s${sc.index}.wav`);
    const speech = await tts(sc.narration, wav);
    sc.start = t; sc.dur = Math.round((speech + 0.35) * 100) / 100; sc.end = t + sc.dur; t = sc.end;
    const padded = path.join(dir, `v${version}_s${sc.index}_p.wav`);
    await ff(['-i', wav, '-af', `apad,atrim=0:${sc.dur}`, '-ar', '48000', '-ac', '1', padded]);
    wavs.push(padded);
    const seg = path.join(dir, `v${version}_s${sc.index}.mp4`);
    if (sc.kind === 'cta') {
      const inputs = ['-f', 'lavfi', '-i', `color=c=0x0B0B14:s=1080x1920:r=30:d=${sc.dur}`];
      const vf = cap.hasLogo ? ['-i', path.join(dir, 'logo.png'), '-filter_complex', '[1:v]scale=300:300[l];[0:v][l]overlay=(W-w)/2:430,format=yuv420p'] : ['-vf', 'format=yuv420p'];
      await ff([...inputs, ...vf, '-t', String(sc.dur), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-r', '30', seg]);
    } else {
      const a = cap.anchors[sc.visual] ?? cap.anchors.hero ?? 0;
      const maxY = Math.max(0, cap.fullH - 1920);
      const y0 = Math.min(maxY, Math.max(0, a - 380)), y1 = Math.min(maxY, Math.max(0, a + 260));
      // Smooth eased scroll across the real page section during the scene.
      const ease = `(1-cos(PI*min(t/${sc.dur},1)))/2`;
      await ff(['-loop', '1', '-framerate', '30', '-t', String(sc.dur), '-i', cap.full,
        '-vf', `crop=1080:1920:0:'${y0}+(${y1 - y0})*${ease}',format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-r', '30', seg]);
    }
    segs.push(seg);
  }
  const list = path.join(dir, `v${version}_list.txt`);
  fs.writeFileSync(list, segs.map((s) => `file '${s}'`).join('\n'));
  const silent = path.join(dir, `v${version}_silent.mp4`);
  await ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', silent]);
  const alist = path.join(dir, `v${version}_alist.txt`);
  fs.writeFileSync(alist, wavs.map((s) => `file '${s}'`).join('\n'));
  const voice = path.join(dir, `v${version}_voice.wav`);
  await ff(['-f', 'concat', '-safe', '0', '-i', alist, '-c', 'copy', voice]);
  const ass = path.join(dir, `v${version}.ass`);
  fs.writeFileSync(ass, buildAss({ hook, scenes }, FONT));
  const out = path.join(dir, `video_v${version}.mp4`);
  await ff(['-i', silent, '-i', voice, '-vf', `ass=${ass}`, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000',
    '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '21', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', '-shortest', out]);
  const script = { version: BRIEF_VERSION, hook, voice: VOICE_ID, scenes: scenes.map(({ kind, narration, on_screen, visual, start, end }) => ({ kind, narration, on_screen, visual, start, end })) };
  return { out, script, scenes };
}

// ---------------------------------------------------------------- QC
async function probe(f) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', f]);
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video') || {}, a = j.streams.find((s) => s.codec_type === 'audio') || {};
  const [n, d] = String(v.r_frame_rate || '0/1').split('/').map(Number);
  const loud = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { maxBuffer: 64 << 20 }).then((r) => r.stderr);
  const lufs = Number((loud.match(/I:\s+(-?[\d.]+) LUFS/g) || []).pop()?.match(/-?[\d.]+/)?.[0]);
  const black = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', f, '-t', '3', '-vf', 'blackdetect=d=0.1:pix_th=0.10', '-an', '-f', 'null', '-'], { maxBuffer: 64 << 20 }).then((r) => r.stderr);
  const bm = black.match(/black_start:0(?:\.0+)?\s+black_end:([\d.]+)/);
  const head = fs.readFileSync(f).subarray(0, 256 * 1024).toString('latin1');
  return { vcodec: v.codec_name, acodec: a.codec_name, width: v.width, height: v.height, pix_fmt: v.pix_fmt, fps: d ? n / d : 0,
    duration: Math.round(Number(j.format.duration) * 100) / 100, size: Number(j.format.size), lufs,
    black_start: bm ? Number(bm[1]) : 0, faststart: head.indexOf('moov') >= 0 && (head.indexOf('mdat') < 0 || head.indexOf('moov') < head.indexOf('mdat')) };
}

async function reviewVideo(f, brief, script, facts, dir) {
  const times = [0.5, ...script.scenes.map((s) => (s.start + s.end) / 2)];
  const images = [];
  for (const [i, t] of times.entries()) {
    const jpg = path.join(dir, `frame_${i}.jpg`);
    await ff(['-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=540:960', '-q:v', '4', jpg]);
    images.push(fs.readFileSync(jpg).toString('base64'));
  }
  const transcript = script.scenes.map((s) => s.narration).join(' ');
  const p = buildReviewPrompt(brief, transcript, facts);
  const parsed = parseReview(await chat(p.system, p.user, { images, numCtx: 16384, timeoutS: 600 }));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed;
}

// ---------------------------------------------------------------- one job
async function produce(idea, onStage = async () => {}) {
  const dir = fs.mkdtempSync(path.join(process.env.FACTORY_WORK || '/tmp', 'vf-'));
  try {
    await onStage('capture');
    const cap = await capture(dir);
    const facts = extractFacts(cap.html);
    if (facts.length < 10) throw new Error(`website facts look wrong (${facts.length} lines); refusing to write claims`);
    let feedback = [], result;
    for (let it = 1; it <= 3; it++) {
      await onStage('brief');
      const brief = LOCAL ? JSON.parse(fs.readFileSync(LOCAL, 'utf8')) : await makeBrief(idea, facts, feedback);
      if (LOCAL) { const v = validateBrief(JSON.stringify(brief), facts); if (!v.ok) log('LOCAL brief warnings:', v.errors.join(' | ')); Object.assign(brief, v.brief); }
      await onStage('render');
      const r = await render(brief, cap, dir, it);
      await onStage('qc');
      const p = await probe(r.out);
      const tech = technicalQc(p);
      let review = { skipped: 'local mode' }, blocking = [];
      if (!LOCAL) { await onStage('review'); const rv = await reviewVideo(r.out, brief, r.script, facts, dir); review = rv.review; blocking = rv.blocking; }
      const bytes = fs.readFileSync(r.out);
      result = { brief, script: r.script, file: r.out, bytes, probe: p, tech, review, blocking, iteration: it, facts };
      log(`iteration ${it}: ${p.duration}s, tech ${tech.length ? 'FAIL ' + tech.join('; ') : 'ok'}, review blocking ${blocking.length}`);
      if (tech.length) throw new Error(`technical QC failed: ${tech.join('; ')}`); // a render bug, not a creative issue
      if (!blocking.length || LOCAL) break;
      feedback = blocking;
    }
    return result;
  } finally {
    if (!LOCAL) fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- DB worker
async function openDb() {
  const pg = (await import('pg')).default;
  const c = new pg.Client({ connectionString: DB_URL, connectionTimeoutMillis: 10000, application_name: 'origin-video-factory' });
  await c.connect();
  await c.query(`SELECT set_config('app.tenant_id', $1, false)`, [TENANT]);
  return c;
}

async function cycle() {
  if (process.env.FACTORY_PAUSED === '1') { log('paused (FACTORY_PAUSED=1)'); return; }
  const c = await openDb();
  try {
    // Enqueue the best fresh idea, within the daily cap.
    const today = (await c.query(`SELECT count(*)::int n FROM video_jobs WHERE created_at > date_trunc('day', now())`)).rows[0].n;
    if (today < MAX_PER_DAY) {
      const q = await c.query(`INSERT INTO video_jobs (tenant_id, analysis_id, voice, publish_block)
        SELECT $1, a.id, $2, $3 FROM topic_analyses a
         WHERE a.decision = 'pursue' AND a.created_at > now() - interval '3 days'
           AND NOT EXISTS (SELECT 1 FROM video_jobs j WHERE j.analysis_id = a.id)
         ORDER BY a.priority DESC, a.created_at DESC LIMIT 1
        ON CONFLICT DO NOTHING RETURNING id, analysis_id`, [TENANT, VOICE_ID, PUBLISH_BLOCK]);
      if (q.rows[0]) log('enqueued job', q.rows[0].id, 'for analysis', q.rows[0].analysis_id);
    } else log(`daily cap reached (${today}/${MAX_PER_DAY})`);
    // Claim one job (queued, or a running one whose lease expired).
    const job = (await c.query(`UPDATE video_jobs SET status='running', attempts=attempts+1, lease_until=now()+interval '45 minutes', updated_at=now(), error=NULL
       WHERE id = (SELECT id FROM video_jobs WHERE (status='queued' OR (status='running' AND lease_until < now())) AND attempts < 3
                   ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`)).rows[0];
    if (!job) { log('no job to run'); return; }
    const idea = (await c.query(`SELECT s.title, a.angle, a.hook_da FROM topic_analyses a JOIN topic_signals s ON s.id=a.topic_id WHERE a.id=$1`, [job.analysis_id])).rows[0];
    log('job', job.id, 'start:', idea.title);
    try {
      const r = await produce(idea, (stage) => c.query(`UPDATE video_jobs SET stage=$2, updated_at=now() WHERE id=$1`, [job.id, stage]));
      const sha = crypto.createHash('sha256').update(r.bytes).digest('hex');
      await c.query(`INSERT INTO video_files (tenant_id, job_id, version, bytes, sha256, duration_s, width, height, script) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (job_id, version) DO NOTHING`, [TENANT, job.id, r.iteration, r.bytes, sha, r.probe.duration, r.probe.width, r.probe.height, JSON.stringify(r.script)]);
      await c.query(`UPDATE video_jobs SET status='review', stage='awaiting_human', brief=$2, qc=$3, review=$4, iterations=$5, lease_until=NULL, updated_at=now() WHERE id=$1`,
        [job.id, JSON.stringify(r.brief), JSON.stringify({ probe: r.probe, failures: r.tech }), JSON.stringify({ ...r.review, unresolved: r.blocking, model: `ollama/${MODEL}` }), r.iteration]);
      log('job', job.id, `done: v${r.iteration}, ${r.probe.duration}s, ${(r.bytes.length / 1048576).toFixed(1)} MB -> awaiting human review`);
    } catch (e) {
      const final = job.attempts >= 3;
      await c.query(`UPDATE video_jobs SET status=$2, error=$3, lease_until=NULL, updated_at=now() WHERE id=$1`, [job.id, final ? 'failed' : 'queued', String(e.message || e).slice(0, 1000)]);
      log('job', job.id, final ? 'FAILED' : 'error, will retry:', e.message);
    }
  } finally { await c.end().catch(() => {}); }
}

if (LOCAL) {
  const r = await produce({ title: 'local test' });
  fs.mkdirSync(path.join(HERE, 'out'), { recursive: true });
  const dest = path.join(HERE, 'out', 'local.mp4'); fs.copyFileSync(r.file, dest);
  console.log(JSON.stringify({ file: dest, probe: r.probe, technical_failures: r.tech, script: r.script }, null, 2));
} else if (LOOP) {
  log(`video factory loop: every ${INTERVAL} min, max ${MAX_PER_DAY}/day, tenant ${TENANT}, model ${MODEL}, voice ${VOICE_ID}`);
  for (;;) { try { await cycle(); } catch (e) { log('cycle ERROR', e.message); } await new Promise((r) => setTimeout(r, INTERVAL * 60000)); }
} else await cycle();
