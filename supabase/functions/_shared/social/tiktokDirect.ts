// TikTok Content Posting API, Direct Post (official, developers.tiktok.com,
// read 2026-12-22). Only what TikTok documents:
//   POST /v2/post/publish/creator_info/query/  (20/min per user token)
//   POST /v2/post/publish/video/init/          (6/min per user token)
//   POST /v2/post/publish/status/fetch/
// Rules enforced before any call (Content Sharing Guidelines):
//   - privacy is chosen by the user from creator_info.privacy_level_options, never defaulted;
//   - an app that has not passed TikTok's audit may only post SELF_ONLY;
//   - branded content cannot be private; commercial toggles are explicit;
//   - comment/duet/stitch stay off unless the user turns them on and the creator allows them;
//   - video length within max_video_post_duration_sec; title at most 2,200 characters;
//   - PULL_FROM_URL only from a URL prefix verified for the app; FILE_UPLOAD sends
//     the file itself and needs no verified domain.
// TikTok documents no API to read or answer comments or direct messages, so
// TikTok is a publishing channel here; conversations stay on other channels.
// No URL imports: Deno and Node.

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const API = "https://open.tiktokapis.com/v2/post/publish";

export type TikTokPrivacy = "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";
export interface CreatorInfo {
  creator_nickname: string; creator_username: string; privacy_level_options: TikTokPrivacy[];
  comment_disabled: boolean; duet_disabled: boolean; stitch_disabled: boolean; max_video_post_duration_sec: number;
}
/** TikTok takes a file in one piece up to 64 MB. */
export const MAX_SINGLE_CHUNK = 64 * 1024 * 1024;

export interface PostChoice {
  /** What the user picked in the UI; null means they have not chosen (no default allowed). */
  privacy: TikTokPrivacy | null;
  title: string;
  allowComment: boolean; allowDuet: boolean; allowStitch: boolean;
  commercial: { on: boolean; yourBrand: boolean; brandedContent: boolean };
  /** Either a verified address TikTok fetches, or the size of a file sent to TikTok. */
  videoUrl?: string; videoSize?: number; durationSec: number; isAigc?: boolean;
  /** The user saw the creator nickname, a preview and the consent text before choosing to post. */
  consentShown: boolean;
}

export class TikTokError extends Error { readonly code: string; constructor(code: string, msg?: string) { super(msg ?? code); this.code = code; } }

async function call<T>(token: string, path: string, body: unknown, f: Fetch): Promise<T> {
  const res = await f(`${API}/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  const code = j?.error?.code;
  if (!res.ok || (code && code !== "ok")) throw new TikTokError(code ?? `http_${res.status}`, j?.error?.message);
  return j.data as T;
}

export const creatorInfo = (token: string, f: Fetch = fetch) => call<CreatorInfo>(token, "creator_info/query/", undefined, f);

/** The consent line TikTok requires above the publish button. */
export function consentText(c: PostChoice["commercial"]): string {
  if (c.on && c.brandedContent) return "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation.";
  return "By posting, you agree to TikTok's Music Usage Confirmation.";
}

/** Checks a post against creator info and TikTok's rules; returns the init body or the reasons it may not be sent. */
export function buildDirectPost(choice: PostChoice, info: CreatorInfo, app: { audited: boolean; verifiedUrlPrefixes: string[] }):
  { ok: true; body: Record<string, unknown> } | { ok: false; reasons: string[] } {
  const r: string[] = [];
  if (!choice.consentShown) r.push("consent_not_shown");
  if (!choice.privacy) r.push("privacy_not_chosen");
  else if (!info.privacy_level_options.includes(choice.privacy)) r.push("privacy_not_offered_by_creator");
  if (!app.audited && choice.privacy && choice.privacy !== "SELF_ONLY") r.push("unaudited_app_private_only");
  if (choice.commercial.on && !choice.commercial.yourBrand && !choice.commercial.brandedContent) r.push("commercial_type_not_chosen");
  if (choice.commercial.on && choice.commercial.brandedContent && choice.privacy === "SELF_ONLY") r.push("branded_content_cannot_be_private");
  if (choice.allowComment && info.comment_disabled) r.push("comments_disabled_by_creator");
  if (choice.allowDuet && info.duet_disabled) r.push("duet_disabled_by_creator");
  if (choice.allowStitch && info.stitch_disabled) r.push("stitch_disabled_by_creator");
  if (choice.durationSec > info.max_video_post_duration_sec) r.push("video_too_long");
  if ([...choice.title].length > 2200) r.push("title_too_long");
  const url = choice.videoUrl ?? "";
  const size = choice.videoSize;
  if (size !== undefined) {
    if (!(size > 0 && size <= MAX_SINGLE_CHUNK)) r.push("video_file_size_not_allowed");
  } else if (!/^https:\/\//.test(url) || !app.verifiedUrlPrefixes.some((p) => url.startsWith(p))) r.push("video_url_not_verified_for_app");
  if (r.length) return { ok: false, reasons: r };
  return { ok: true, body: {
    post_info: {
      title: choice.title, privacy_level: choice.privacy, disable_comment: !choice.allowComment, disable_duet: !choice.allowDuet, disable_stitch: !choice.allowStitch,
      brand_content_toggle: choice.commercial.on && choice.commercial.brandedContent, brand_organic_toggle: choice.commercial.on && choice.commercial.yourBrand,
      ...(choice.isAigc ? { is_aigc: true } : {}),
    },
    source_info: size !== undefined
      ? { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 }
      : { source: "PULL_FROM_URL", video_url: url },
  } };
}

/** Fetches creator info fresh (as the guidelines require), validates, then starts the post. */
export async function directPost(token: string, choice: PostChoice, app: { audited: boolean; verifiedUrlPrefixes: string[] }, f: Fetch = fetch) {
  const info = await creatorInfo(token, f);
  const b = buildDirectPost(choice, info, app);
  if (b.ok === false) throw new TikTokError("refused_before_sending", b.reasons.join(","));
  return await call<{ publish_id: string; upload_url?: string }>(token, "video/init/", b.body, f);
}

export type PublishStatus = "PROCESSING_DOWNLOAD" | "PROCESSING_UPLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED" | string;
export const publishStatus = (token: string, publishId: string, f: Fetch = fetch) =>
  call<{ status: PublishStatus; fail_reason?: string }>(token, "status/fetch/", { publish_id: publishId }, f);

/** Sends the whole file to the address TikTok gave for this post. */
export async function uploadVideo(uploadUrl: string, video: Uint8Array, contentType: string, f: Fetch = fetch) {
  if (!uploadUrl.startsWith("https://")) throw new TikTokError("bad_upload_url");
  const res = await f(uploadUrl, {
    method: "PUT",
    headers: { "content-type": contentType, "content-range": `bytes 0-${video.length - 1}/${video.length}` },
    body: video as unknown as BodyInit,
  });
  // 201 means TikTok has the whole file; 206 would mean only a part of it.
  if (res.status !== 201) throw new TikTokError(`upload_http_${res.status}`);
}
