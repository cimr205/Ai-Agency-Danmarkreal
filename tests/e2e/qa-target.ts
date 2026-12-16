/**
 * Where the E2E suite is allowed to point. Every spec and the global setup
 * read the backend from here, so no test can silently hit production.
 */
const PRODUCTION_REFS = ["wzprtuffudjphuisfqnt", "vbxlpxhvojlaisxcipyh"];

function isLocalHost(url: string) {
  try {
    const h = new URL(url).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h.endsWith(".localhost") || h.endsWith(".test");
  } catch {
    return false;
  }
}

/** Throws if the environment names a production backend or a non-local one. */
export function assertIsolatedTarget(env: NodeJS.ProcessEnv = process.env) {
  const values = Object.entries(env)
    .filter(([k]) => /SUPABASE|QA_BASE_URL/.test(k))
    .map(([, v]) => v ?? "");
  // Supabase keys are JWTs whose payload names the project ref in base64.
  const decoded = values.flatMap((v) => {
    const part = v.split(".")[1];
    if (!part) return [];
    try { return [Buffer.from(part, "base64url").toString("utf8")]; } catch { return []; }
  });
  const joined = [...values, ...decoded].join(" ");
  for (const ref of PRODUCTION_REFS) {
    if (joined.includes(ref)) throw new Error("E2E refuses to run: a production Supabase reference is in the environment");
  }
  const url = env.VITE_SUPABASE_URL ?? "";
  if (url && !isLocalHost(url)) throw new Error("E2E refuses to run: VITE_SUPABASE_URL is not a local Supabase");
  const base = env.QA_BASE_URL ?? "http://localhost:8080";
  if (!isLocalHost(base)) throw new Error("E2E refuses to run: QA_BASE_URL is not a local address");
}

export function qaSupabaseUrl(): string {
  assertIsolatedTarget();
  const url = process.env.VITE_SUPABASE_URL;
  if (!url) throw new Error("VITE_SUPABASE_URL must point at the isolated local Supabase");
  return url.replace(/\/$/, "");
}
