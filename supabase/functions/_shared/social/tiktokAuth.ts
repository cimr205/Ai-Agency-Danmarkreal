// TikTok Login Kit for web (developers.tiktok.com): authorize, exchange the
// code, refresh and revoke. No URL imports: Deno and Node.

import { TikTokError } from "./tiktokDirect.ts";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const TIKTOK_SCOPES = ["user.info.basic", "video.publish"];

export interface TikTokApp { clientKey: string; clientSecret: string; redirectUri: string; audited: boolean }

/** Null until the app's key, secret and redirect address are all configured. */
export function tiktokApp(get: (key: string) => string | undefined): TikTokApp | null {
  const clientKey = get("TIKTOK_CLIENT_KEY")?.trim();
  const clientSecret = get("TIKTOK_CLIENT_SECRET")?.trim();
  const redirectUri = get("TIKTOK_REDIRECT_URI")?.trim();
  if (!clientKey || !clientSecret || !redirectUri) return null;
  return { clientKey, clientSecret, redirectUri, audited: get("TIKTOK_AUDITED") === "true" };
}

export function authorizeUrl(app: TikTokApp, state: string): string {
  const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
  url.searchParams.set("client_key", app.clientKey);
  url.searchParams.set("scope", TIKTOK_SCOPES.join(","));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", app.redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

export interface Tokens { open_id: string; access_token: string; expires_in: number; refresh_token: string; refresh_expires_in: number; scope: string }

async function post(path: string, params: Record<string, string>, f: Fetch): Promise<Record<string, unknown>> {
  const res = await f(`https://open.tiktokapis.com/v2/oauth/${path}/`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new TikTokError(String(body.error ?? `http_${res.status}`), body.error_description);
  return body;
}

async function tokens(app: TikTokApp, params: Record<string, string>, f: Fetch): Promise<Tokens> {
  const body = await post("token", { client_key: app.clientKey, client_secret: app.clientSecret, ...params }, f);
  if (!body.access_token || !body.refresh_token || !body.open_id) throw new TikTokError("incomplete_token_answer");
  return body as unknown as Tokens;
}

export async function exchangeCode(app: TikTokApp, code: string, f: Fetch = fetch): Promise<Tokens> {
  const result = await tokens(app, { code, grant_type: "authorization_code", redirect_uri: app.redirectUri }, f);
  // The user can untick a permission on TikTok's screen.
  const granted = String(result.scope ?? "").split(",");
  if (!TIKTOK_SCOPES.every((s) => granted.includes(s))) throw new TikTokError("permission_missing");
  return result;
}

export const refreshTokens = (app: TikTokApp, refreshToken: string, f: Fetch = fetch) =>
  tokens(app, { grant_type: "refresh_token", refresh_token: refreshToken }, f);

export async function revoke(app: TikTokApp, accessToken: string, f: Fetch = fetch) {
  await post("revoke", { client_key: app.clientKey, client_secret: app.clientSecret, token: accessToken }, f);
}
