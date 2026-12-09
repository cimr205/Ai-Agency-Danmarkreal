// Free-only AI router (see _shared/aiRouter.ts). Server-to-server only: the
// caller must present the platform's own LOCAL_LLM_API_KEY, so this is not a
// public AI endpoint. JWT verification is off because callers are our other
// edge functions, which send that key instead of a user token.
import { constantTimeEqual, listModels, routeChat, routerConfigFromEnv } from "../_shared/aiRouter.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const cfg = routerConfigFromEnv((k) => Deno.env.get(k));
  if (!cfg) return json(503, { error: { message: "AI router not configured" } });

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !constantTimeEqual(token, cfg.callerKey)) return json(401, { error: { message: "Unauthorized" } });

  const path = new URL(req.url).pathname.replace(/\/$/, "");
  if (req.method === "GET" && path.endsWith("/models")) return listModels(cfg);
  if (req.method !== "POST" || !path.endsWith("/chat/completions")) return json(404, { error: { message: "Not found" } });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: { message: "Invalid JSON" } });
  }
  return routeChat(body, cfg, { fetch, now: Date.now, log: (m) => console.warn(m) });
});
