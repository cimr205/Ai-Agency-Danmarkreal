-- ORIGIN 005: Trend Radar (additive only).
-- 24/7 B2B trend pipeline: public topic signals -> LLM analysis -> ranked video ideas, plus a run log
-- so every pipeline step is visible in the dashboard.
-- Creates no data, changes no existing table, drops nothing. Rollback: 005_trend_radar.down.sql.
-- Tenant isolation: same policy as 002 (app.tenant_id, FORCE RLS).

BEGIN;

-- A topic seen in a public source (RSS / official public API). Only what the source returned.
CREATE TABLE IF NOT EXISTS topic_signals (
  id             bigserial PRIMARY KEY,
  tenant_id      text NOT NULL REFERENCES tenants(id),
  source         text NOT NULL CHECK (source ~ '^[a-z0-9_]{2,40}$'),  -- e.g. google_trends_dk, hackernews_top
  region         text,                                             -- DK, US, GLOBAL
  title          text NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  url            text,
  traffic_hint   text,                                             -- as published by the source, e.g. "20.000+"
  raw            jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(raw) = 'object'),
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  seen_count     integer NOT NULL DEFAULT 1 CHECK (seen_count >= 1),
  dedupe_key     text NOT NULL,
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, dedupe_key)
);

-- One LLM analysis per topic per prompt version (idempotent re-runs).
CREATE TABLE IF NOT EXISTS topic_analyses (
  id              bigserial PRIMARY KEY,
  tenant_id       text NOT NULL,
  topic_id        bigint NOT NULL,
  prompt_version  text NOT NULL,
  model           text NOT NULL,                       -- e.g. ollama/qwen3.5:4b
  b2b_relevance   numeric(3,1) NOT NULL CHECK (b2b_relevance BETWEEN 0 AND 10),
  viral_potential numeric(3,1) NOT NULL CHECK (viral_potential BETWEEN 0 AND 10),
  brand_fit       numeric(3,1) NOT NULL CHECK (brand_fit BETWEEN 0 AND 10),
  risk            numeric(3,1) NOT NULL CHECK (risk BETWEEN 0 AND 10),  -- 10 = high risk
  priority        numeric(3,1) NOT NULL CHECK (priority BETWEEN 0 AND 10),
  decision        text NOT NULL CHECK (decision IN ('pursue', 'watch', 'skip')),
  angle           text,
  hook_da         text,
  hook_en         text,
  outline         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(outline) = 'array'),
  video_format    text,
  reasons         text[] NOT NULL DEFAULT '{}',
  latency_ms      integer,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (topic_id, tenant_id) REFERENCES topic_signals(id, tenant_id),
  UNIQUE (tenant_id, topic_id, prompt_version),
  CHECK (decision <> 'pursue' OR (priority >= 7.0 AND risk <= 4.0))
);

-- Every pipeline step, so the dashboard can show what ran, when, and what it found.
CREATE TABLE IF NOT EXISTS radar_runs (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL REFERENCES tenants(id),
  stage        text NOT NULL CHECK (stage IN ('collect', 'analyze', 'own_metrics', 'heartbeat')),
  source       text,
  status       text NOT NULL CHECK (status IN ('running', 'ok', 'partial', 'error')),
  items_in     integer NOT NULL DEFAULT 0,
  items_new    integer NOT NULL DEFAULT 0,
  detail       text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);

CREATE INDEX IF NOT EXISTS topic_signals_seen_idx  ON topic_signals (tenant_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS topic_analyses_rank_idx ON topic_analyses (tenant_id, decision, priority DESC);
CREATE INDEX IF NOT EXISTS radar_runs_recent_idx   ON radar_runs (tenant_id, started_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['topic_signals','topic_analyses','radar_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true))$p$, t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'origin_app') THEN
    GRANT SELECT, INSERT, UPDATE ON topic_signals, topic_analyses, radar_runs TO origin_app;
    GRANT USAGE, SELECT ON SEQUENCE topic_signals_id_seq, topic_analyses_id_seq, radar_runs_id_seq TO origin_app;
  END IF;
END $$;

COMMIT;
