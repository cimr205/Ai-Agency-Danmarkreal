#!/usr/bin/env bash
# Run SQL regression tests against a THROWAWAY local Postgres (never production).
# Applies every migration to an empty database with minimal Supabase stubs, then
# runs the given test files (default: supabase/tests/dashboard_invoice_aggregates.test.sql).
#
# Needs: a local Postgres 16 server + psql. Connection via the usual PG* env vars:
#   PGHOST/PGPORT/PGUSER (defaults below). Refuses to run against a non-local host.
# Migrations that need infrastructure a plain Postgres lacks (pgtap, pg_cron,
# storage.buckets, extensions.digest) are expected to fail and
# are listed, not hidden; any OTHER failure aborts.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${QA_DB:-qa_harness}"; HOST="${PGHOST:-/var/run/postgresql}"
case "$HOST" in /*|localhost|127.0.0.1) ;; *) echo "refusing non-local host: $HOST" >&2; exit 2;; esac
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
EXPECTED_INFRA_FAILS='enable_pgtap|durable_bulk_email|fix_get_invitation_by_token|video_studio|company_lookup_cache_cleanup'

dropdb --if-exists "$DB" >/dev/null 2>&1 || true
createdb "$DB"
"${PSQL[@]}" <<'SQL'
create schema if not exists auth; create schema if not exists extensions; create schema if not exists storage; create schema if not exists vault;
do $$ begin
 if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
 if not exists (select 1 from pg_roles where rolname='supabase_admin') then create role supabase_admin nologin; end if;
end $$;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create or replace function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
create extension if not exists pgcrypto; create extension if not exists "uuid-ossp";
do $$ begin if not exists (select 1 from pg_publication where pubname='supabase_realtime') then create publication supabase_realtime; end if; end $$;
SQL

unexpected=0
for f in $(ls supabase/migrations/*.sql | sort); do
  if ! "${PSQL[@]}" -f "$f" >/dev/null 2>&1; then
    if echo "$f" | grep -Eq "$EXPECTED_INFRA_FAILS"; then echo "  (expected infra failure) $f"
    else echo "UNEXPECTED migration failure: $f" >&2; unexpected=1; fi
  fi
done
[ "$unexpected" = 0 ] || exit 1

tests=("$@"); [ ${#tests[@]} -gt 0 ] || tests=(supabase/tests/dashboard_invoice_aggregates.test.sql)
for t in "${tests[@]}"; do echo "== $t"; "${PSQL[@]}" -f "$t"; done
echo "SQL regression: OK"
