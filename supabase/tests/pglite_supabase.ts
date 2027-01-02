// Supabase stand-ins for PGlite (Postgres 17 in WASM): the auth, storage, cron,
// net and vault pieces the migrations use, pgcrypto's digest/gen_random_bytes,
// and the complete migration history. Used by pglite_pgtap_runner.ts and by Deno
// tests that drive edge-function code against the real schema.
//
// This is not real Supabase: auth.uid()/auth.role() read request.jwt.claim.* the
// way Supabase does, but GoTrue, storage and cron do not run. CI stays the
// reference (database-kernel.yml runs `supabase test db`).
import { PGlite } from "npm:@electric-sql/pglite@0.3.14";
import { pgtap } from "npm:@electric-sql/pglite@0.3.14/pgtap";
import { pg_trgm } from "npm:@electric-sql/pglite@0.3.14/contrib/pg_trgm";
import { uuid_ossp } from "npm:@electric-sql/pglite@0.3.14/contrib/uuid_ossp";

export { PGlite };
const root = new URL("../", import.meta.url);
export const extensions = { pgtap, pg_trgm, uuid_ossp };

/** A migrated database to work in. */
export async function migratedDb(snapshot?: File | Blob): Promise<PGlite> {
  const db = await PGlite.create({ extensions, loadDataDir: snapshot ?? await migratedSnapshot() });
  await db.exec("set search_path = public, extensions;");
  return db;
}

export const STANDIN = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator nologin; create role supabase_admin nologin; create role dashboard_user nologin;
create schema extensions; create schema auth; create schema storage; create schema cron; create schema net; create schema vault;
grant usage on schema public, extensions, auth, storage to anon, authenticated, service_role;
alter role postgres set search_path = public, extensions;
set search_path = public, extensions;
create publication supabase_realtime;

create function auth.uid() returns uuid language sql stable as
  $$ select nullif(coalesce(current_setting('request.jwt.claim.sub', true), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(coalesce(current_setting('request.jwt.claim.role', true), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')::text $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb,
       jsonb_build_object('sub', current_setting('request.jwt.claim.sub', true), 'role', current_setting('request.jwt.claim.role', true))) $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt() ->> 'email' $$;
create table auth.users (
  instance_id uuid, id uuid primary key default gen_random_uuid(), aud text, role text, email text, encrypted_password text,
  email_confirmed_at timestamptz, invited_at timestamptz, confirmation_token text, recovery_token text,
  last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}'::jsonb, raw_user_meta_data jsonb default '{}'::jsonb,
  is_super_admin boolean, created_at timestamptz default now(), updated_at timestamptz default now(),
  phone text, phone_confirmed_at timestamptz, confirmed_at timestamptz, banned_until timestamptz,
  deleted_at timestamptz, is_sso_user boolean not null default false, is_anonymous boolean not null default false);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  provider text, provider_id text, identity_data jsonb, email text, created_at timestamptz default now(), updated_at timestamptz default now(), last_sign_in_at timestamptz);
create table auth.audit_log_entries (instance_id uuid, id uuid primary key default gen_random_uuid(), payload json, created_at timestamptz default now(), ip_address text default '');
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now());
grant execute on all functions in schema auth to anon, authenticated, service_role;
grant select on auth.users to service_role;

create table storage.buckets (id text primary key, name text not null, owner uuid, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], avif_autodetection boolean default false,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text,
  owner uuid, owner_id text, metadata jsonb, path_tokens text[] generated always as (string_to_array(name, '/')) stored, version text,
  user_metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now());
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select reverse(split_part(reverse(name), '.', 1)) $$;
grant select, insert, update, delete on storage.objects, storage.buckets to anon, authenticated, service_role;
grant execute on all functions in schema storage to anon, authenticated, service_role;

create table cron.job (jobid bigserial primary key, schedule text, command text, nodename text default 'localhost', nodeport int default 5432,
  database text default 'postgres', username text default 'postgres', active boolean default true, jobname text unique);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as
  $$ insert into cron.job(jobname, schedule, command) values (job_name, schedule, command)
     on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.schedule(schedule text, command text) returns bigint language sql as
  $$ insert into cron.job(schedule, command) values (schedule, command) returning jobid $$;
create function cron.unschedule(job_name text) returns boolean language sql as
  $$ with d as (delete from cron.job where jobname = job_name returning 1) select exists (select 1 from d) $$;
create function cron.unschedule(job_id bigint) returns boolean language sql as
  $$ with d as (delete from cron.job where jobid = job_id returning 1) select exists (select 1 from d) $$;

create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 0::bigint $$;
create function net.http_get(url text, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 0::bigint $$;

create table net._http_response (id bigint primary key, status_code integer, content text, timed_out boolean, error_msg text, created timestamptz default now());

create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text, created_at timestamptz default now());
create view vault.decrypted_secrets as select id, name, secret, secret as decrypted_secret, description, created_at from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as
  $$ insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id $$;

-- pgcrypto is not in PGlite; these cover what the migrations call.
create function extensions.digest(data bytea, type text) returns bytea language plpgsql immutable strict as $$
begin
  case lower(type)
    when 'sha256' then return sha256(data); when 'sha512' then return sha512(data);
    when 'sha224' then return sha224(data); when 'sha384' then return sha384(data);
    when 'md5' then return decode(md5(data), 'hex');
    else raise exception 'digest type % not in the stand-in', type;
  end case;
end $$;
create function extensions.digest(data text, type text) returns bytea language sql immutable strict as
  $$ select extensions.digest(convert_to(data, 'UTF8'), type) $$;
create function extensions.gen_random_bytes(n integer) returns bytea language sql volatile as
  $$ select decode(string_agg(lpad(to_hex((random() * 255)::int), 2, '0'), ''), 'hex') from generate_series(1, n) $$;
create function extensions.hmac(data text, key text, type text) returns bytea language sql immutable as
  $$ select extensions.digest(key || data, type) $$;
create function extensions.hmac(data bytea, key bytea, type text) returns bytea language sql immutable as
  $$ select extensions.digest(key || data, type) $$;
grant execute on all functions in schema extensions to anon, authenticated, service_role;
`;

// Statements that only make sense on a real Supabase host.
function adapt(sql: string): string {
  return sql
    .replace(/create extension if not exists pg_cron[^;]*;/gi, "")
    .replace(/create extension if not exists (pgcrypto|pg_net|"pg_net"|pg_graphql|supabase_vault|pg_stat_statements)[^;]*;/gi, "");
}

/** A fresh PGlite with the stand-ins and every migration applied, dumped for cheap copies. */
export async function migratedSnapshot(): Promise<File | Blob> {
  const db = await PGlite.create({ extensions });
  await db.exec(STANDIN);
  const dir = new URL("migrations/", root);
  const files = [...Deno.readDirSync(dir)].map((e) => e.name).filter((n) => n.endsWith(".sql")).sort();
  for (const f of files) {
    try {
      await db.exec(adapt(await Deno.readTextFile(new URL(f, dir))));
    } catch (e) {
      throw new Error(`migration ${f}: ${(e as Error).message}`);
    }
  }
  console.error(`# applied ${files.length} migrations`);
  const dump = await db.dumpDataDir("none");
  await db.close();
  return dump;
}


// ── A small PostgREST stand-in: the supabase-js calls edge code makes, as the service role.
type Row = Record<string, unknown>;
type Result = { data: unknown; error: { code: string; message: string } | null };
const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`unsupported identifier ${s}`);
  return `"${s}"`;
};
// A filter column may be a JSON text path, as in PostgREST: "execution_payload->>key".
const col = (s: string) => {
  const m = /^([a-z_][a-z0-9_]*)->>([a-z_][a-z0-9_]*)$/.exec(s);
  return m ? `${ident(m[1])}->>'${m[2]}'` : ident(s);
};
const pgError = (e: unknown) => ({ code: String((e as { code?: string }).code ?? ""), message: (e as Error).message });

class Query implements PromiseLike<Result> {
  private cols = "*";
  private where: string[] = [];
  private params: unknown[] = [];
  private orderBy: string[] = [];
  private max: number | null = null;
  private mode: "many" | "maybe" | "single" = "many";
  private write: { kind: "insert" | "update"; values: Row | Row[] } | null = null;
  constructor(private db: PGlite, private table: string) {}
  private p(v: unknown) { this.params.push(Array.isArray(v) || v === null || typeof v !== "object" ? v : JSON.stringify(v)); return `$${this.params.length}`; }
  select(cols = "*") { this.cols = cols.split(",").map((c) => c.trim() === "*" ? "*" : ident(c.trim())).join(", "); return this; }
  eq(c: string, v: unknown) { this.where.push(`${col(c)}::text = ${this.p(String(v))}`); return this; }
  neq(c: string, v: unknown) { this.where.push(`${col(c)}::text is distinct from ${this.p(String(v))}`); return this; }
  in(c: string, vs: unknown[]) { this.where.push(`${col(c)}::text = any(${this.p(vs.map(String))}::text[])`); return this; }
  is(c: string, v: null | boolean) { this.where.push(`${col(c)} is ${v === null ? "null" : v ? "true" : "false"}`); return this; }
  or(expr: string) {
    const parts = expr.split(",").map((t) => {
      const [c, op, ...rest] = t.split(".");
      if (op !== "eq") throw new Error(`unsupported or() operator ${op}`);
      return `${ident(c)}::text = ${this.p(rest.join("."))}`;
    });
    this.where.push(`(${parts.join(" or ")})`);
    return this;
  }
  order(c: string, o?: { ascending?: boolean }) { this.orderBy.push(`${ident(c)} ${o?.ascending === false ? "desc" : "asc"}`); return this; }
  limit(n: number) { this.max = n; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }
  single() { this.mode = "single"; return this; }
  insert(values: Row | Row[]) { this.write = { kind: "insert", values }; return this; }
  update(values: Row) { this.write = { kind: "update", values }; return this; }
  private sql(): string {
    const t = `public.${ident(this.table)}`;
    const w = this.where.length ? ` where ${this.where.join(" and ")}` : "";
    if (this.write?.kind === "insert") {
      const rows = Array.isArray(this.write.values) ? this.write.values : [this.write.values];
      const keys = Object.keys(rows[0]);
      const tuples = rows.map((r) => `(${keys.map((k) => this.p(r[k])).join(", ")})`);
      return `insert into ${t} (${keys.map(ident).join(", ")}) values ${tuples.join(", ")} returning ${this.cols}`;
    }
    if (this.write?.kind === "update") {
      const sets = Object.entries(this.write.values).map(([k, v]) => `${ident(k)} = ${this.p(v)}`);
      return `update ${t} set ${sets.join(", ")}${w} returning ${this.cols}`;
    }
    return `select ${this.cols} from ${t}${w}${this.orderBy.length ? ` order by ${this.orderBy.join(", ")}` : ""}${this.max != null ? ` limit ${this.max}` : ""}`;
  }
  async run(): Promise<Result> {
    try {
      const rows = (await this.db.query<Row>(this.sql(), this.params)).rows;
      if (this.mode === "many") return { data: rows, error: null };
      if (rows.length > 1) return { data: null, error: { code: "PGRST116", message: "more than one row" } };
      if (!rows.length && this.mode === "single") return { data: null, error: { code: "PGRST116", message: "no rows" } };
      return { data: rows[0] ?? null, error: null };
    } catch (e) {
      return { data: null, error: pgError(e) };
    }
  }
  then<A = Result, B = never>(ok?: ((r: Result) => A | PromiseLike<A>) | null, no?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, no);
  }
}

/** supabase-js shaped client over PGlite, acting as the service role (auth.role() = 'service_role'). */
export function serviceClient(db: PGlite) {
  const asService = "select set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false), set_config('request.jwt.claim.sub', '', false)";
  const ready = db.query(asService);
  return {
    from: (table: string) => new Query(db, table),
    async rpc(fn: string, args: Record<string, unknown> = {}): Promise<Result> {
      await ready;
      try {
        const overloads = (await db.query<{ names: string[] | null; types: string[]; retset: boolean; composite: boolean; void: boolean }>(
          `select coalesce(p.proargnames, '{}') as names, array(select format_type(t, null) from unnest(p.proargtypes) t) as types,
                  p.proretset as retset, rt.typtype = 'c' as composite, p.prorettype = 'void'::regtype as void
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type rt on rt.oid = p.prorettype
            where n.nspname = 'public' and p.proname = $1`, [fn])).rows;
        const keys = Object.keys(args).filter((k) => args[k] !== undefined);
        const f = overloads.find((o) => keys.every((k) => (o.names ?? []).includes(k)));
        if (!f) return { data: null, error: { code: "PGRST202", message: `no function ${fn}(${keys.join(", ")})` } };
        const params: unknown[] = [];
        const named = keys.map((k) => {
          const type = f.types[(f.names ?? []).indexOf(k)];
          const v = args[k];
          // PGlite serializes by the parameter's type: JSON values as values, the rest as JS scalars.
          params.push(v === null || type === "jsonb" || type === "json" || typeof v !== "object" || Array.isArray(v) ? v : JSON.stringify(v));
          return `${ident(k)} => $${params.length}::${type}`;
        }).join(", ");
        const call = `public.${ident(fn)}(${named})`;
        const sql = f.retset ? `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as r from ${call} t`
          : f.void ? `select ${call}, null::jsonb as r`
          : f.composite ? `select to_jsonb(t) as r from ${call} t` : `select to_jsonb(${call}) as r`;
        const rows = (await db.query<{ r: unknown }>(sql, params)).rows;
        return { data: rows[0]?.r ?? null, error: null };
      } catch (e) {
        return { data: null, error: pgError(e) };
      }
    },
  };
}
