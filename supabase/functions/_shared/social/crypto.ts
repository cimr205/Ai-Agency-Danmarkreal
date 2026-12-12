// AES-GCM encryption for third-party credentials stored server-side
// (UGCdrop OAuth tokens, optional per-tenant OpenPost tokens). Same scheme as
// _shared/metaToken.ts, but the key is passed in so it is testable and can be
// rotated: rows carry key_version, and decryption picks the matching key.

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

async function keyFrom(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new Error("SOCIAL_TOKEN_ENCRYPTION_KEY must be at least 32 characters");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export interface Sealed { ciphertext: string; iv: string; key_version: number }

/** keys: version → secret. The highest version encrypts. */
export type KeyRing = Record<number, string>;

export function keyRingFromEnv(get: (k: string) => string | undefined): KeyRing {
  const ring: KeyRing = {};
  const current = get("SOCIAL_TOKEN_ENCRYPTION_KEY");
  const version = Number(get("SOCIAL_TOKEN_KEY_VERSION")) || 1;
  if (current) ring[version] = current;
  const previous = get("SOCIAL_TOKEN_ENCRYPTION_KEY_PREVIOUS");
  if (previous && version > 1) ring[version - 1] = previous;
  return ring;
}

export async function seal(plaintext: string, ring: KeyRing): Promise<Sealed> {
  const versions = Object.keys(ring).map(Number);
  if (!versions.length) throw new Error("SOCIAL_TOKEN_ENCRYPTION_KEY is not configured");
  const v = Math.max(...versions);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(ring[v]), new TextEncoder().encode(plaintext));
  return { ciphertext: toBase64(new Uint8Array(enc)), iv: toBase64(iv), key_version: v };
}

export async function unseal(s: Sealed, ring: KeyRing): Promise<string> {
  const secret = ring[s.key_version];
  if (!secret) throw new Error(`No decryption key for key_version ${s.key_version}`);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(s.iv) as unknown as ArrayBuffer },
    await keyFrom(secret),
    fromBase64(s.ciphertext) as unknown as ArrayBuffer,
  );
  return new TextDecoder().decode(plain);
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
