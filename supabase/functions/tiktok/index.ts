import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { isCompanyManager } from "../_shared/roles.ts";
import { keyRingFromEnv, seal, unseal } from "../_shared/social/crypto.ts";
import { authorizeUrl, exchangeCode, refreshTokens, revoke, type TikTokApp, tiktokApp, type Tokens } from "../_shared/social/tiktokAuth.ts";
import {
  creatorInfo, directPost, type PostChoice, publishStatus, TikTokError, uploadVideo,
} from "../_shared/social/tiktokDirect.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-tiktok-post",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const env = (key: string) => Deno.env.get(key);
/** Large enough for a short video, small enough to hold in the function's memory once. */
const MAX_VIDEO = 50 * 1024 * 1024;

// deno-lint-ignore no-explicit-any
type Db = any;

async function sealed(tokens: Tokens) {
  const ring = keyRingFromEnv(env);
  const access = await seal(tokens.access_token, ring);
  const refresh = await seal(tokens.refresh_token, ring);
  return {
    open_id: tokens.open_id,
    access_token_ciphertext: access.ciphertext,
    access_token_iv: access.iv,
    access_key_version: access.key_version,
    access_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    refresh_token_ciphertext: refresh.ciphertext,
    refresh_token_iv: refresh.iv,
    refresh_key_version: refresh.key_version,
    refresh_expires_at: new Date(Date.now() + tokens.refresh_expires_in * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  };
}

/** A usable access token, refreshed when it is about to run out. Null when the company must connect again. */
async function accessToken(db: Db, app: TikTokApp, companyId: string): Promise<{ token: string; openId: string } | null> {
  const { data: row } = await db.from("tiktok_connections").select("*").eq("company_id", companyId).maybeSingle();
  if (!row) return null;
  const ring = keyRingFromEnv(env);
  const openId = row.open_id as string;
  if (Date.parse(row.access_expires_at) > Date.now() + 5 * 60_000) {
    return { openId, token: await unseal({ ciphertext: row.access_token_ciphertext, iv: row.access_token_iv, key_version: row.access_key_version }, ring) };
  }
  if (Date.parse(row.refresh_expires_at) <= Date.now()) return null;
  const refresh = await unseal({ ciphertext: row.refresh_token_ciphertext, iv: row.refresh_token_iv, key_version: row.refresh_key_version }, ring);
  const next = await refreshTokens(app, refresh);
  // Only over the row that was refreshed: a disconnect or a new connection wins.
  const { data: saved, error } = await db.from("tiktok_connections").update(await sealed(next))
    .eq("company_id", companyId).eq("refresh_token_ciphertext", row.refresh_token_ciphertext).select("company_id");
  if (error) throw new Error("The TikTok connection could not be saved");
  return saved?.length ? { openId, token: next.access_token } : null;
}

Deno.serve(withSentry("tiktok", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("authorization");
  if (!auth) return json({ error: "Unauthorized" }, 401);

  const db = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: { user }, error: authError } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (authError || !user) return json({ error: "Unauthorized" }, 401);
  const { data: profile } = await db.from("profiles").select("company_id").eq("user_id", user.id).single();
  if (!profile?.company_id) return json({ error: "No company" }, 403);
  const companyId = profile.company_id as string;
  // Connecting an account and posting in the company's name.
  if (!(await isCompanyManager(db, user.id))) return json({ error: "Only an owner or admin can use TikTok" }, 403);

  const app = tiktokApp(env);
  // A post carries the video as the body and everything else in this header, so
  // the file passes through to TikTok and is never stored here.
  const header = req.headers.get("x-tiktok-post");
  let input: Record<string, unknown>;
  try {
    input = header
      ? { ...JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(header), (c) => c.charCodeAt(0)))), action: "post" }
      : await req.json();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }
  const action = String(input.action ?? "");
  if (!app || !Object.keys(keyRingFromEnv(env)).length) {
    return action === "status" ? json({ configured: false, connected: false }) : json({ error: "TikTok is not configured", code: "tiktok_not_configured" }, 503);
  }

  try {
    if (action === "status") {
      const { data } = await db.from("tiktok_connections").select("refresh_expires_at,open_id").eq("company_id", companyId).maybeSingle();
      return json({ configured: true, connected: !!data && Date.parse(data.refresh_expires_at) > Date.now(), account: data?.open_id, audited: app.audited });
    }
    if (action === "start") {
      const id = crypto.randomUUID();
      const { error } = await db.from("oauth_states").insert({
        id, company_id: companyId, provider: "tiktok", created_by: user.id,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      });
      if (error) throw new Error("Unable to start OAuth");
      return json({ authorization_url: authorizeUrl(app, id) });
    }
    if (action === "callback") {
      // One use, and only by the person who started it, for the same company.
      const { data: state } = await db.from("oauth_states").update({ consumed_at: new Date().toISOString() })
        .eq("id", String(input.state ?? "")).eq("provider", "tiktok").eq("company_id", companyId).eq("created_by", user.id)
        .is("consumed_at", null).gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
      if (!state) return json({ error: "Invalid or expired OAuth state" }, 400);
      const row = await sealed(await exchangeCode(app, String(input.code ?? "")));
      const { error } = await db.from("tiktok_connections").upsert({ ...row, company_id: companyId, connected_by: user.id });
      if (error) throw new Error("The TikTok connection could not be saved");
      return json({ connected: true });
    }

    if (action === "disconnect") {
      // Forgetting our copy must not depend on TikTok answering or the token still working.
      await accessToken(db, app, companyId).then((held) => held && revoke(app, held.token))
        .catch((cause) => console.error("TikTok revoke failed", String(cause)));
      const { error } = await db.from("tiktok_connections").delete().eq("company_id", companyId);
      if (error) throw new Error("Could not disconnect");
      return json({ connected: false });
    }

    const held = await accessToken(db, app, companyId);
    if (!held) return json({ error: "Connect TikTok first", code: "tiktok_not_connected" }, 409);
    const { token, openId } = held;
    if (action === "creator") return json({ creator: await creatorInfo(token), audited: app.audited });

    const postId = String(input.postId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(postId)) return json({ error: "Missing post id" }, 400);
    const read = () => db.from("tiktok_posts").select("publish_id,status,fail_reason,created_at").eq("company_id", companyId).eq("id", postId).maybeSingle();

    if (action === "post_status") {
      const { data: post } = await read();
      if (!post?.publish_id) {
        // Without TikTok's id nothing was ever uploaded, so an old attempt is over.
        const abandoned = post?.status === "SENDING" && Date.now() - Date.parse(post.created_at) > 10 * 60_000;
        return json({ status: abandoned || !post ? "FAILED" : post.status, failReason: post?.fail_reason ?? null });
      }
      const now = await publishStatus(token, post.publish_id);
      await db.from("tiktok_posts").update({ status: now.status, fail_reason: now.fail_reason ?? null }).eq("company_id", companyId).eq("id", postId);
      return json({ status: now.status, failReason: now.fail_reason ?? null });
    }

    if (action !== "post") return json({ error: "Unknown action" }, 400);
    // What the user saw on screen must be the account that gets the post.
    if (input.account !== openId) return json({ error: "The TikTok account was changed. Reload the page.", code: "tiktok_account_changed" }, 409);
    const tooBig = () => json({ error: "The video is larger than 50 MB", code: "video_file_size_not_allowed" }, 413);
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_VIDEO) return tooBig();
    const type = req.headers.get("content-type") ?? "";
    if (!header || !["video/mp4", "video/quicktime"].includes(type)) return json({ error: "Only MP4 and MOV videos can be posted" }, 400);
    const video = new Uint8Array(await req.arrayBuffer());
    if (!video.length) return json({ error: "The video is empty" }, 400);
    if (video.length > MAX_VIDEO) return tooBig();

    const { error: claimed } = await db.from("tiktok_posts").insert({ id: postId, company_id: companyId, created_by: user.id });
    if (claimed) {
      const { data: earlier } = await read();
      return earlier ? json({ status: earlier.status, failReason: earlier.fail_reason }) : json({ error: "Could not start the post" }, 500);
    }
    let sent = false;
    try {
      const choice = { ...(input.choice as PostChoice), videoUrl: undefined, videoSize: video.length };
      const started = await directPost(token, choice, { audited: app.audited, verifiedUrlPrefixes: [] });
      // Saved before the upload: a post that TikTok knows about is never started twice.
      const { data: saved, error: saveError } = await db.from("tiktok_posts").update({ publish_id: started.publish_id })
        .eq("company_id", companyId).eq("id", postId).select("id");
      if (saveError || !saved?.length) throw new Error("The post could not be recorded, so the video was not sent");
      sent = true;
      await uploadVideo(started.upload_url ?? "", video, type);
      await db.from("tiktok_posts").update({ status: "PROCESSING_UPLOAD" }).eq("company_id", companyId).eq("id", postId);
      return json({ status: "PROCESSING_UPLOAD" });
    } catch (cause) {
      const code = cause instanceof TikTokError ? cause.code : "send_failed";
      const reason = cause instanceof Error ? cause.message : code;
      // Once TikTok has the post, only TikTok can say what became of it.
      if (!sent) await db.from("tiktok_posts").update({ status: "FAILED", fail_reason: reason }).eq("company_id", companyId).eq("id", postId);
      throw cause;
    }
  } catch (cause) {
    const code = cause instanceof TikTokError ? cause.code : undefined;
    const message = cause instanceof Error ? cause.message : "Unknown error";
    console.error("tiktok failed", action, code ?? message);
    return json({ error: message, detail: message, code }, 502);
  }
}));
