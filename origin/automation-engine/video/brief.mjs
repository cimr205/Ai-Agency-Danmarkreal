// ORIGIN Video Factory core. Pure functions (no I/O) so they are unit-tested and reused by the worker.
//
// Honesty rules:
//  - Product claims may only come from the live public website text (FACTS). Every claim in a brief must
//    quote a supporting sentence from FACTS, which we check deterministically. Anything else is rejected.
//  - Footage is real: scroll captures of the public website. No fake UI, no invented demos.
//  - "Viral" is never predicted as a number. The brief states a hypothesis; only real TikTok metrics,
//    after a human has published, can confirm it.
//  - Nothing in this module publishes anything.

export const BRIEF_VERSION = 'brief-v1';

// Sections of the public Danish landing page we can film. `anchor` is visible text located on the page.
export const VISUALS = {
  hero:     { anchor: 'Mindre stack. Mere forretning.', label: 'Forside' },
  overview: { anchor: 'Otte værktøjer. Ét sammenhængende system.', label: 'Alle moduler' },
  crm:      { anchor: 'CRM & Salg', label: 'CRM & Salg' },
  ai:       { anchor: 'AI-Assistent', label: 'AI-Assistent' },
  hr:       { anchor: 'HR & Medarbejdere', label: 'HR & Medarbejdere' },
  invoice:  { anchor: 'Fakturering', label: 'Fakturering' },
};

const decode = (s) => String(s ?? '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');

/** Visible text + FAQ answers of the landing page -> list of fact sentences. */
export function extractFacts(html) {
  const s = String(html);
  const faq = [...s.matchAll(/"text":\s*"([^"]{10,400})"/g)].map((m) => m[1]);
  const feat = (s.match(/"featureList":\s*"([^"]+)"/) || [])[1];
  const price = (s.match(/"price":\s*"(\d+)"/) || [])[1];
  const body = s.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n').split('\n').map((x) => decode(x).replace(/\s+/g, ' ').trim()).filter((x) => x.length > 3);
  const facts = [...new Set([...body, ...faq.map(decode), feat && `Funktioner: ${decode(feat)}`, price && `Pris fra ${price} kr. pr. bruger pr. måned`].filter(Boolean))];
  return facts.slice(0, 120);
}

const norm = (x) => String(x).toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** True when `quote` appears (normalised) inside one of the facts. */
export function supported(quote, facts) {
  const q = norm(quote);
  return q.length >= 8 && facts.some((f) => norm(f).includes(q));
}

export function buildBriefPrompt(idea, facts, feedback = []) {
  const visuals = Object.entries(VISUALS).map(([k, v]) => `${k} (${v.label})`).join(', ');
  return {
    system: [
      'You are the creative director for AI Agency Danmark, a Danish B2B software company.',
      'You write ORIGINAL short TikTok videos (15-35 seconds) in natural, spoken Danish for owners of Danish B2B service firms (3-30 employees).',
      'Product facts you may use are ONLY the FACTS below, copied from the company website. Never invent features, numbers, customers, results or prices.',
      'Every product claim must list the exact FACTS sentence fragment that supports it (copy it character for character).',
      'The trend is only inspiration for the angle. Do not mention other companies, people or news outlets by name.',
      'No hype words like "revolutionerende", no guarantees, no fake urgency.',
      'Reply with ONE JSON object and nothing else.',
      '',
      'FACTS:',
      ...facts.map((f) => `- ${f}`),
    ].join('\n'),
    user: [
      `Trend idea (from our trend radar): ${idea.title}`,
      idea.angle ? `Suggested angle: ${idea.angle}` : null,
      idea.hook_da ? `Suggested hook: ${idea.hook_da}` : null,
      feedback.length ? `Fix these problems from the previous version:\n- ${feedback.join('\n- ')}` : null,
      '',
      'Return JSON with exactly these keys:',
      '{"buyer":"the precise B2B buyer","problem":"their concrete problem","why_it_matters":"one sentence",',
      '"feature":"the ONE product module that solves it, as named in FACTS",',
      '"hooks":[{"text":"Danish hook, max 9 words, spoken in the first 2 seconds","why":"..."}, 3 different hooks],',
      '"chosen_hook":0,',
      `"scenes":[{"narration":"spoken Danish, max 22 words","on_screen":"max 5 words","visual":"one of: ${visuals}"}, 3-5 scenes; scene 1 speaks the chosen hook],`,
      '"cta":"Danish call to action, max 10 words, pointing to aiagencydanmark.dk",',
      '"claims":[{"claim":"product claim made in the narration","fact":"exact supporting fragment copied from FACTS"}],',
      '"hypothesis":"why this video could resonate with the buyer (a hypothesis, no numbers)"}',
    ].filter((x) => x !== null).join('\n'),
  };
}

const str = (x, max) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);
const words = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
export const WORDS_PER_SECOND = 2.5; // measured-ish pace of the Danish voice at length_scale 1.0

/** Parse + validate a brief. Returns {ok, brief, errors}. Errors are written so they can be fed back to the model. */
export function validateBrief(raw, facts) {
  let o;
  try { const s = String(raw); o = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); }
  catch (e) { return { ok: false, errors: [`output was not valid JSON (${e.message})`] }; }
  const errors = [];
  const b = {
    buyer: str(o.buyer, 200), problem: str(o.problem, 300), why_it_matters: str(o.why_it_matters, 300),
    feature: str(o.feature, 80), cta: str(o.cta, 120), hypothesis: str(o.hypothesis, 400),
    hooks: Array.isArray(o.hooks) ? o.hooks.map((h) => ({ text: str(h?.text, 120), why: str(h?.why, 200) })).filter((h) => h.text).slice(0, 5) : [],
    chosen_hook: Number.isInteger(o.chosen_hook) ? o.chosen_hook : 0,
    scenes: Array.isArray(o.scenes) ? o.scenes.map((s) => ({ narration: str(s?.narration, 300), on_screen: str(s?.on_screen, 60), visual: str(s?.visual, 20) })).filter((s) => s.narration) : [],
    claims: Array.isArray(o.claims) ? o.claims.map((c) => ({ claim: str(c?.claim, 200), fact: str(c?.fact, 300) })).filter((c) => c.claim) : [],
  };
  for (const k of ['buyer', 'problem', 'feature', 'cta', 'hypothesis']) if (!b[k]) errors.push(`missing "${k}"`);
  if (b.hooks.length < 3) errors.push('need 3 different hook candidates');
  if (!b.hooks[b.chosen_hook]) b.chosen_hook = 0;
  if (b.scenes.length < 3 || b.scenes.length > 5) errors.push(`need 3-5 scenes, got ${b.scenes.length}`);
  for (const [i, s] of b.scenes.entries()) {
    if (!VISUALS[s.visual]) s.visual = i === 0 ? 'hero' : 'overview';
    if (words(s.narration) > 26) errors.push(`scene ${i + 1} narration too long (${words(s.narration)} words, max 22)`);
    if (s.on_screen && words(s.on_screen) > 6) s.on_screen = s.on_screen.split(/\s+/).slice(0, 5).join(' ');
  }
  if (b.hooks[b.chosen_hook]?.text && words(b.hooks[b.chosen_hook].text) > 11) errors.push('chosen hook too long (max 9 words)');
  const spoken = b.scenes.map((s) => s.narration).join(' ') + ' ' + (b.cta || '');
  const est = words(spoken) / WORDS_PER_SECOND + 0.4 * (b.scenes.length + 1);
  b.est_seconds = Math.round(est * 10) / 10;
  if (est < 14) errors.push(`script too short (~${b.est_seconds}s, need 15-35s)`);
  if (est > 34) errors.push(`script too long (~${b.est_seconds}s, need 15-35s); cut words`);
  if (!b.claims.length) errors.push('list at least one product claim with its supporting FACTS fragment');
  for (const c of b.claims) if (!c.fact || !supported(c.fact, facts)) errors.push(`claim "${c.claim}" is not supported by an exact FACTS fragment`);
  const banned = /(garant|revolution|100 ?%|nummer ?1|bedste i danmark|gratis for evigt)/i;
  if (banned.test(spoken)) errors.push('remove hype/guarantee wording');
  return errors.length ? { ok: false, brief: b, errors } : { ok: true, brief: b, errors: [] };
}

/** Split narration into short subtitle cues timed by character share within [start, end]. */
export function cues(text, start, end, maxWords = 4) {
  const w = String(text).split(/\s+/).filter(Boolean);
  const chunks = [];
  for (let i = 0; i < w.length; i += maxWords) chunks.push(w.slice(i, i + maxWords).join(' '));
  const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
  let t = start; const out = [];
  for (const c of chunks) { const d = (end - start) * (c.length / total); out.push({ start: t, end: t + d, text: c }); t += d; }
  return out;
}

const assTime = (t) => { const cs = Math.max(0, Math.round(t * 100)); const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60; return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
const assEsc = (s) => String(s).replace(/[{}\\]/g, '').replace(/\n/g, '\\N');

/** ASS subtitle file: burned-in captions + big hook title + per-scene on-screen label. */
export function buildAss(timeline, font = 'Inter') {
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},78,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,7,2,2,90,90,560,1
Style: Hook,${font},96,&H00111111,&H00111111,&H00FFFFFF,&H0000E5FF,-1,0,0,0,100,100,0,0,3,26,0,8,80,80,260,1
Style: Label,${font},54,&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,1,0,3,16,0,8,80,80,140,1
Style: Cta,${font},84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,90,90,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const ev = [];
  for (const sc of timeline.scenes) {
    if (sc.kind === 'cta') { ev.push(`Dialogue: 1,${assTime(sc.start)},${assTime(sc.end)},Cta,,0,0,0,,{\\fad(200,0)}${assEsc(sc.narration)}`); continue; }
    for (const c of cues(sc.narration, sc.start, sc.end)) ev.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Cap,,0,0,0,,${assEsc(c.text)}`);
    if (sc.index === 0 && timeline.hook) ev.push(`Dialogue: 2,${assTime(0)},${assTime(Math.min(sc.end, 2.8))},Hook,,0,0,0,,{\\fad(0,150)}${assEsc(timeline.hook)}`);
    else if (sc.on_screen) ev.push(`Dialogue: 1,${assTime(sc.start)},${assTime(Math.min(sc.end, sc.start + 2.5))},Label,,0,0,0,,{\\fad(120,120)}${assEsc(sc.on_screen)}`);
  }
  return head + ev.join('\n') + '\n';
}

/** Technical TikTok checks on ffprobe/ebur128 output. Returns list of failures (empty = pass). */
export function technicalQc(p) {
  const f = [];
  if (p.vcodec !== 'h264') f.push(`video codec ${p.vcodec}, need h264`);
  if (p.acodec !== 'aac') f.push(`audio codec ${p.acodec}, need aac`);
  if (p.width !== 1080 || p.height !== 1920) f.push(`resolution ${p.width}x${p.height}, need 1080x1920`);
  if (!(p.duration >= 15 && p.duration <= 35)) f.push(`duration ${p.duration}s, need 15-35s`);
  if (Math.abs(p.fps - 30) > 0.5) f.push(`fps ${p.fps}, need 30`);
  if (p.pix_fmt !== 'yuv420p') f.push(`pixel format ${p.pix_fmt}, need yuv420p`);
  if (!(p.lufs >= -17 && p.lufs <= -11)) f.push(`loudness ${p.lufs} LUFS, need about -14`);
  if (p.size > 25 * 1024 * 1024) f.push(`file ${Math.round(p.size / 1048576)} MB, max 25`);
  if (p.black_start > 0.3) f.push(`opens with ${p.black_start}s of black`);
  if (!p.faststart) f.push('moov atom not at start (no faststart)');
  return f;
}

export function buildReviewPrompt(brief, transcript, facts) {
  return {
    system: [
      'You are an independent reviewer of short B2B TikTok videos for a Danish software company. You did not write this video.',
      'You see frames from the FINAL rendered MP4 (first frame = second 0.5) plus the exact spoken transcript.',
      'Judge only what you can see/read. Be strict but concrete. Product claims must be supported by FACTS.',
      'Reply with ONE JSON object and nothing else.',
      '', 'FACTS:', ...facts.slice(0, 60).map((f) => `- ${f}`),
    ].join('\n'),
    user: [
      `Target buyer: ${brief.buyer}`, `Problem: ${brief.problem}`, `Hook: ${brief.hooks?.[brief.chosen_hook]?.text}`, `CTA: ${brief.cta}`,
      `Transcript: ${transcript}`, '',
      'Return JSON: {"hook_visible_first_second":true/false,"captions_readable":true/false,"text_overlaps_or_cut_off":true/false,',
      '"footage_matches_message":true/false,"unsupported_claims":["..."],"speaks_to_buyer":true/false,"cta_clear":true/false,',
      '"issues":[{"severity":"high|low","problem":"...","fix":"concrete change to the script"}],"summary":"one sentence"}',
    ].join('\n'),
  };
}

/** Normalise the model review; `blocking` lists the issues that must trigger a re-render. */
export function parseReview(raw) {
  let o;
  try { const s = String(raw); o = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return { ok: false, error: 'review not JSON' }; }
  const issues = (Array.isArray(o.issues) ? o.issues : []).map((i) => ({ severity: i?.severity === 'high' ? 'high' : 'low', problem: str(i?.problem, 200), fix: str(i?.fix, 200) })).filter((i) => i.problem);
  const blocking = [];
  if (o.hook_visible_first_second === false) blocking.push('hook text must be visible and readable in the first second');
  if (o.captions_readable === false) blocking.push('captions were not readable');
  if (o.text_overlaps_or_cut_off === true) blocking.push('on-screen text overlaps or is cut off; use fewer/shorter words');
  if (Array.isArray(o.unsupported_claims) && o.unsupported_claims.filter(Boolean).length) blocking.push(`remove unsupported claims: ${o.unsupported_claims.filter(Boolean).join('; ').slice(0, 200)}`);
  for (const i of issues) if (i.severity === 'high') blocking.push(i.fix || i.problem);
  return { ok: true, review: { ...o, issues }, blocking: [...new Set(blocking)].slice(0, 5) };
}
