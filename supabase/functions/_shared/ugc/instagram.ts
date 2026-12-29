// Instagram API with Instagram Login (no Facebook page needed). Portable.
// https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/
// Not yet exercised against a real Instagram account.

export interface InstagramApp { appId: string; appSecret: string; redirectUri: string }

const GRAPH = "https://graph.instagram.com";
const VERSION = "v27.0";

export class InstagramError extends Error {
  /** true: Instagram answered and refused, so nothing happened. */
  constructor(message: string, readonly rejected: boolean) {
    super(message);
  }
}

async function call(fetcher: typeof fetch, url: string, init?: RequestInit): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let res: Response;
  try {
    res = await fetcher(url, { ...init, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new InstagramError("instagram_unreachable", false);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new InstagramError(`instagram_${res.status}`, res.status >= 400 && res.status < 500);
  if (!body) throw new InstagramError("instagram_bad_reply", false);
  return body;
}

export function authorizeUrl(app: InstagramApp, state: string): string {
  const q = new URLSearchParams({
    client_id: app.appId,
    redirect_uri: app.redirectUri,
    response_type: "code",
    scope: "instagram_business_basic,instagram_business_content_publish",
    state,
  });
  return `https://www.instagram.com/oauth/authorize?${q}`;
}

/** Code → long-lived (60 day) token plus the account it belongs to. */
export async function connect(fetcher: typeof fetch, app: InstagramApp, code: string) {
  const form = new FormData();
  form.set("client_id", app.appId);
  form.set("client_secret", app.appSecret);
  form.set("grant_type", "authorization_code");
  form.set("redirect_uri", app.redirectUri);
  form.set("code", code.replace(/#_$/, ""));
  const short = await call(fetcher, "https://api.instagram.com/oauth/access_token", { method: "POST", body: form });
  const first = short.data?.[0] ?? short;
  if (!String(first.permissions ?? "").includes("instagram_business_content_publish")) {
    throw new InstagramError("instagram_permission_missing", true);
  }
  const q = new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: app.appSecret, access_token: first.access_token });
  const long = await call(fetcher, `${GRAPH}/access_token?${q}`);
  const me = await call(fetcher, `${GRAPH}/${VERSION}/me?fields=user_id,username`, {
    headers: { Authorization: `Bearer ${long.access_token}` },
  });
  return {
    token: String(long.access_token),
    expiresIn: Number(long.expires_in) || 60 * 86400,
    userId: String(me.user_id ?? first.user_id),
    username: me.username ? String(me.username) : null,
  };
}

export async function refreshToken(fetcher: typeof fetch, token: string) {
  const q = new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token });
  const body = await call(fetcher, `${GRAPH}/refresh_access_token?${q}`);
  return { token: String(body.access_token), expiresIn: Number(body.expires_in) || 60 * 86400 };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

/** Uploads the reel without publishing it. It is always declared as AI-generated. */
export async function createReel(fetcher: typeof fetch, token: string, userId: string, videoUrl: string, caption: string): Promise<string> {
  const body = await call(fetcher, `${GRAPH}/${VERSION}/${encodeURIComponent(userId)}/media`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ media_type: "REELS", video_url: videoUrl, caption, is_ai_generated: true }),
  });
  if (!body.id) throw new InstagramError("instagram_bad_reply", false);
  return String(body.id);
}

export async function reelStatus(fetcher: typeof fetch, token: string, containerId: string): Promise<string> {
  const body = await call(fetcher, `${GRAPH}/${VERSION}/${encodeURIComponent(containerId)}?fields=status_code`, { headers: auth(token) });
  return String(body.status_code ?? "IN_PROGRESS");
}

export async function publishReel(fetcher: typeof fetch, token: string, userId: string, containerId: string): Promise<string> {
  const body = await call(fetcher, `${GRAPH}/${VERSION}/${encodeURIComponent(userId)}/media_publish`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ creation_id: containerId }),
  });
  if (!body.id) throw new InstagramError("instagram_bad_reply", false);
  return String(body.id);
}
