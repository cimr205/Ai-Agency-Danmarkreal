// OpenRouter video and image generation. Portable: no Deno globals.
// Contracts from https://openrouter.ai/docs (videos and images APIs); they have
// not yet been exercised with a paid request.

export interface MediaDeps { fetch: typeof fetch; apiKey: string }

const BASE = "https://openrouter.ai/api/v1";

/** The model speaks the script itself. */
export const SPEAKING_MODEL = "heygen/heygen-video-1";
/** The model lip-syncs to a recording of the person's own voice. */
export const VOICE_MODEL = "heygen/avatar-iv";
export const IMAGE_MODEL = "bytedance-seed/seedream-4.5";

// US cents per second, from the public model list. Used to book money up front;
// the provider's reported cost replaces the estimate when the video is done.
const CENTS_PER_SECOND: Record<string, number> = { [SPEAKING_MODEL]: 8, [VOICE_MODEL]: 5 };
const REFERENCE_IMAGE_CENTS = 4;
/** The speaking model makes 5 to 30 seconds. */
const MAX_SPOKEN_SECONDS = 30;
export const MAX_VOICE_SECONDS = 60;
export const IMAGE_CENTS = 10;

/** Spoken length of a script at about 2.3 words a second. */
export function speakingSeconds(script: string): number {
  const words = script.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(5, Math.ceil(words / 2.3));
}

export function renderPlan(script: string, hasVoice: boolean) {
  const model = hasVoice ? VOICE_MODEL : SPEAKING_MODEL;
  // A recording's length is checked before it is sent; book the longest allowed.
  const seconds = hasVoice ? MAX_VOICE_SECONDS : speakingSeconds(script);
  if (!hasVoice && seconds > MAX_SPOKEN_SECONDS) throw new Error("ugc_script_too_long");
  const image = hasVoice ? 0 : REFERENCE_IMAGE_CENTS;
  return { model, seconds, cents: Math.ceil(seconds * CENTS_PER_SECOND[model]) + image };
}

/**
 * Length of a recording in exactly the format the app uploads (16 kHz, mono,
 * 16 bit PCM), or null. A header is a claim; only this layout cannot understate.
 */
export function wavSeconds(bytes: Uint8Array): number | null {
  const text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 44 || text(0) !== "RIFF" || text(8) !== "WAVE" || text(12) !== "fmt " || text(36) !== "data") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const canonical = view.getUint32(16, true) === 16 && view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === 16000 && view.getUint32(28, true) === 32000 &&
    view.getUint16(32, true) === 2 && view.getUint16(34, true) === 16;
  return canonical ? (bytes.length - 44) / 32000 : null;
}

const LANGUAGE = { da: "Danish", en: "English", de: "German" } as const;

/** Direction for a believable phone video: ordinary place, small movements, natural face. */
export function videoPrompt(script: string, language: "da" | "en" | "de", hasVoice: boolean): string {
  const direction = "Vertical selfie video filmed by hand on a phone, ordinary room or workplace, natural daylight, slight camera movement. " +
    "Relaxed, everyday face: blinks, small head movements, eyebrows lifting on the important word, a brief smile at the end, eyes on the camera with short natural glances away. No studio look, no captions.";
  return hasVoice ? direction : `${direction} The person says in ${LANGUAGE[language]}, calmly and conversationally: "${script.replace(/"/g, "'")}"`;
}

export class MediaError extends Error {
  /** true: the provider definitely did not take the job, so nothing is billed. */
  constructor(message: string, readonly rejected: boolean) {
    super(message);
  }
}

async function call(deps: MediaDeps, url: string, init?: RequestInit): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let res: Response;
  try {
    res = await deps.fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${deps.apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new MediaError("provider_unreachable", false);
  }
  if (!res.ok) throw new MediaError(`provider_${res.status}`, res.status >= 400 && res.status < 500 && res.status !== 408);
  const body = await res.json().catch(() => null);
  if (!body) throw new MediaError("provider_bad_reply", false);
  return body;
}

export async function submitVideo(
  deps: MediaDeps,
  input: { model: string; prompt: string; seconds: number; portraitUrl: string; audioUrl?: string },
): Promise<{ id: string; pollingUrl: string }> {
  const references: unknown[] = [{ type: "image_url", image_url: { url: input.portraitUrl } }];
  if (input.audioUrl) references.push({ type: "audio_url", audio_url: { url: input.audioUrl } });
  const body = await call(deps, `${BASE}/videos`, {
    method: "POST",
    body: JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      aspect_ratio: "9:16",
      resolution: "1080p",
      // with a recording, the audio decides the length
      ...(input.audioUrl ? {} : { duration: input.seconds }),
      input_references: references,
    }),
  });
  if (typeof body.id !== "string") throw new MediaError("provider_bad_reply", false);
  return { id: body.id, pollingUrl: typeof body.polling_url === "string" ? body.polling_url : `${BASE}/videos/${body.id}` };
}

/** The key is only ever sent to OpenRouter itself. */
const isProviderUrl = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "openrouter.ai";
  } catch {
    return false;
  }
};

export type VideoState =
  | { state: "working" }
  | { state: "failed"; error: string; cents: number | null }
  | { state: "done"; url: string; cents: number | null };

export async function pollVideo(deps: MediaDeps, pollingUrl: string): Promise<VideoState> {
  const url = new URL(pollingUrl, BASE).href;
  if (!isProviderUrl(url)) throw new MediaError("provider_bad_url", false);
  const body = await call(deps, url);
  const cost = typeof body.usage?.cost === "number" ? Math.ceil(body.usage.cost * 100) : null;
  if (["failed", "cancelled", "expired"].includes(body.status)) return { state: "failed", error: `video_${body.status}`, cents: cost ?? 0 };
  if (body.status !== "completed") return { state: "working" };
  const out = body.unsigned_urls?.[0] ?? body.urls?.[0];
  return typeof out === "string" ? { state: "done", url: out, cents: cost } : { state: "failed", error: "video_missing", cents: cost }; // made, so maybe billed
}

export async function downloadMedia(deps: MediaDeps, url: string, maxBytes = 100 * 1024 * 1024): Promise<Uint8Array> {
  if (!url.startsWith("https://")) throw new MediaError("provider_bad_url", false);
  const res = await deps.fetch(url, {
    headers: isProviderUrl(url) ? { Authorization: `Bearer ${deps.apiKey}` } : {},
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok || Number(res.headers.get("content-length")) > maxBytes) throw new MediaError("download_failed", false);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > maxBytes) throw new MediaError("download_failed", false);
  return bytes;
}

/** A face of a person who does not exist. */
export async function generatePortrait(deps: MediaDeps, description: string): Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg" }> {
  const body = await call(deps, `${BASE}/images`, {
    method: "POST",
    body: JSON.stringify({
      model: IMAGE_MODEL,
      prompt: "Photorealistic vertical smartphone selfie of an invented, ordinary adult who does not exist and resembles no real or famous person. " +
        `Natural skin texture, imperfect daylight, everyday clothes, at home or at work. ${description.slice(0, 300)}`,
    }),
  });
  const first = body.data?.[0];
  let bytes: Uint8Array;
  if (typeof first?.b64_json === "string") bytes = Uint8Array.from(atob(first.b64_json), (c) => c.charCodeAt(0));
  else if (typeof first?.url === "string") bytes = await downloadMedia(deps, first.url, 10 * 1024 * 1024);
  else throw new MediaError("provider_bad_reply", false);
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  if (!png && !(bytes[0] === 0xff && bytes[1] === 0xd8)) throw new MediaError("not_an_image", false);
  return { bytes, mime: png ? "image/png" : "image/jpeg" };
}
