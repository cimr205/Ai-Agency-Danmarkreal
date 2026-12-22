import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import type { LookupCache, LookupDeps } from "./companyLookup.ts";

const TABLE = "company_lookup_cache";
const MAX_MEMORY_ENTRIES = 500;
const memory = new Map<string, { value: unknown; expiresAt: number }>();

function remember(key: string, value: unknown, expiresAt: number) {
  // Entries can hold names of owners and management, so don't keep expired ones.
  for (const [k, entry] of memory) if (entry.expiresAt <= Date.now()) memory.delete(k);
  if (memory.size >= MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value!);
  memory.set(key, { value, expiresAt });
}

/**
 * Two-level cache: this isolate's memory, then a table shared by all isolates
 * (edge isolates are short-lived, and provider quotas are shared). It only
 * holds public registry data, no tenant data, but that includes names of owners
 * and management. A pg_cron job deletes expired rows. If the table cannot be
 * reached, lookups keep working with the in-memory level.
 */
// deno-lint-ignore no-explicit-any
export function createCache(supabase: SupabaseClient<any, any, any>): LookupCache {
  return {
    async get(key) {
      const hit = memory.get(key);
      if (hit && hit.expiresAt > Date.now()) return hit.value;
      memory.delete(key);
      try {
        const { data } = await supabase.from(TABLE)
          .select("payload, expires_at")
          .eq("cache_key", key)
          .gt("expires_at", new Date().toISOString())
          .maybeSingle();
        if (!data) return null;
        remember(key, data.payload, Date.parse(data.expires_at));
        return data.payload;
      } catch {
        return null;
      }
    },
    async set(key, value, ttlSeconds) {
      const expiresAt = Date.now() + ttlSeconds * 1000;
      remember(key, value, expiresAt);
      try {
        const [{ error }] = await Promise.all([
          supabase.from(TABLE).upsert({
            cache_key: key,
            payload: value,
            expires_at: new Date(expiresAt).toISOString(),
          }),
          supabase.from(TABLE).delete().lt("expires_at", new Date().toISOString()),
        ]);
        if (error) console.warn("company-lookup: cache write failed:", error.message);
      } catch {
        // Memory still has it.
      }
    },
  };
}

/** Dependencies for companyLookup.ts. Needs a service-role client (cache table). */
// deno-lint-ignore no-explicit-any
export function companyLookupDeps(supabase: SupabaseClient<any, any, any>): LookupDeps {
  return { fetch, env: (name) => Deno.env.get(name), cache: createCache(supabase) };
}
