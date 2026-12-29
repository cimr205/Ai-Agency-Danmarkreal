// A deactivated employee keeps a valid login, and most functions read the
// company with a service client, so every user request is checked here first.
// The token is only decoded to refuse a request: each function still verifies
// it. No URL imports, the tests load this file directly.

export interface GuardConfig { url: string; serviceKey: string; fetchFn?: typeof fetch }

type Handler<A extends unknown[]> = (req: Request, ...rest: A) => Response | Promise<Response>;

const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };

/** The user id of a signed-in user's token; null for service, anonymous and provider credentials. */
export function userIdFromAuthorization(header: string | null): string | null {
  const payload = header?.replace(/^\s*Bearer\s+/i, "").trim().split(".")[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return claims?.role === "authenticated" && typeof claims.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
}

export function refuseDeactivated<A extends unknown[]>(handler: Handler<A>, config: GuardConfig | null): Handler<A> {
  if (!config) return handler;
  return async (req: Request, ...rest: A): Promise<Response> => {
    const userId = req.method === "OPTIONS" ? null : userIdFromAuthorization(req.headers.get("authorization"));
    if (!userId) return await handler(req, ...rest);
    let deactivated: unknown;
    try {
      const res = await (config.fetchFn ?? fetch)(`${config.url}/rest/v1/rpc/user_is_deactivated`, {
        method: "POST",
        headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, "content-type": "application/json" },
        body: JSON.stringify({ _user_id: userId }),
      });
      // A forged subject that is not a uuid is refused by the function's own login check.
      if (res.status === 400) return await handler(req, ...rest);
      if (!res.ok) throw new Error(`lookup returned ${res.status}`);
      deactivated = await res.json();
    } catch (e) {
      console.error("membership check failed", e instanceof Error ? e.message : String(e));
      return new Response(JSON.stringify({ error: "Could not verify your membership, try again" }), { status: 503, headers });
    }
    if (deactivated !== false) return new Response(JSON.stringify({ error: "Account deactivated" }), { status: 403, headers });
    return await handler(req, ...rest);
  };
}
