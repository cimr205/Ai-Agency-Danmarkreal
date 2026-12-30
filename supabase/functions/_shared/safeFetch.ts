// The one SSRF guard for URLs a tenant (or a scraped page) controls.
// A hostname check alone is not enough: a public name can resolve to a private
// address, and a redirect can point anywhere. So the host is resolved and every
// address checked, and redirects are never followed here.
//
// Known limit: fetch() resolves the name again, so a DNS answer that changes
// between this check and the request (rebinding) is not covered — the runtime
// gives no way to pin the connection to the checked address over TLS.

export type ResolveDns = (host: string, type: "A" | "AAAA") => Promise<string[]>;
export interface SafeFetchDeps { fetch?: typeof fetch; resolveDns?: ResolveDns }

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

/**
 * The address could not be checked (DNS down, no answer, or no resolver in this
 * runtime). Nothing is sent, but unlike UnsafeUrlError it says nothing against
 * the URL, so the caller should try again.
 */
export class UnresolvedHostError extends Error {
  readonly retryable = true;
  readonly uncertain = false;
  constructor(message: string) {
    super(message);
    this.name = "UnresolvedHostError";
  }
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isPublicIp(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = ip.match(IPV4);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (!ip.includes(":")) return false;
  // IPv6: only global unicast (2000::/3). That leaves out loopback, link-local,
  // unique-local, multicast, IPv4-mapped and NAT64. Within it, 6to4 and Teredo
  // embed an IPv4 address and 2001:db8 is documentation.
  const [first, second = ""] = ip.split(":");
  const head = parseInt(first || "0", 16);
  if (!(head >= 0x2000 && head <= 0x3fff)) return false;
  if (head === 0x2002) return false;
  if (head === 0x2001 && (second === "" || second === "0" || second === "db8")) return false;
  return true;
}

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** Literal checks only: https, no credentials, not a private name or address. */
export function isSafeWebhookUrl(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = hostOf(url);
  if (!host || host === "localhost" || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return false;
  if (IPV4.test(host) || host.includes(":")) return isPublicIp(host);
  return host.includes(".");
}

const defaultResolve: ResolveDns = (host, type) => {
  // deno-lint-ignore no-explicit-any
  const deno = (globalThis as any).Deno;
  if (typeof deno?.resolveDns !== "function") return Promise.reject(new Error("DNS lookup is not available in this runtime"));
  return deno.resolveDns(host, type);
};

/** Throws unless the host is, or resolves only to, public addresses. Fails closed. */
export async function assertPublicHost(url: URL, resolveDns: ResolveDns = defaultResolve): Promise<void> {
  const host = hostOf(url);
  if (IPV4.test(host) || host.includes(":")) {
    if (!isPublicIp(host)) throw new UnsafeUrlError("URL points to a private address");
    return;
  }
  const answers = await Promise.allSettled([resolveDns(host, "A"), resolveDns(host, "AAAA")]);
  const addresses = answers.flatMap((a) => a.status === "fulfilled" ? a.value : []);
  if (!addresses.length) {
    const why = answers.map((a) => a.status === "rejected" ? String((a.reason as Error)?.message ?? a.reason) : "").find(Boolean);
    throw new UnresolvedHostError(`Could not resolve ${host}${why ? `: ${why}` : ""}`);
  }
  if (!addresses.every(isPublicIp)) throw new UnsafeUrlError("URL resolves to a private address");
}

/** fetch for a tenant-supplied webhook URL. A 3xx comes back as-is (not ok). */
export async function safeFetch(raw: string, init: RequestInit = {}, deps: SafeFetchDeps = {}): Promise<Response> {
  if (!isSafeWebhookUrl(raw)) throw new UnsafeUrlError("Blocked: webhook URL must be public https");
  await assertPublicHost(new URL(raw), deps.resolveDns);
  return await (deps.fetch ?? fetch)(raw, { ...init, redirect: "manual" });
}

/**
 * For the page readers that follow redirects themselves (each hop goes through
 * here): adds the DNS check to their literal hostname check.
 */
export const dnsGuardedFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  await assertPublicHost(url);
  return await fetch(input, init);
};

/** At most `max` characters of the body, without buffering a huge response. */
export async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length < max) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return text.slice(0, max);
}
