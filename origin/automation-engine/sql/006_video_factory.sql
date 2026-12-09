-- ORIGIN 006: Video Factory (additive only).
-- Trend Radar "pursue" ideas -> creative brief -> script -> render -> automatic QC -> human approval queue.
-- Nothing here publishes anything: the furthest a video can get is status 'approved' by a human.
-- Creates no data, drops nothing; only adds one UNIQUE constraint to topic_analyses (needed for a
-- tenant-safe composite foreign key). Rollback: 006_video_factory.down.sql.
-- Tenant isolation: same policy as 002/005 (app.tenant_id, FORCE RLS).

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'topic_analyses_id_tenant_key') THEN
    ALTER TABLE topic_analyses ADD CONSTRAINT topic_analyses_id_tenant_key UNIQUE (id, tenant_id);
  END IF;
END $$;

-- One production job per idea. A job is a small state machine with a lease, so a crashed worker's
-- job is picked up again, and at most one worker renders it at a time.
CREATE TABLE IF NOT EXISTS video_jobs (
  id             bigserial PRIMARY KEY,
  tenant_id      text NOT NULL REFERENCES tenants(id),
  analysis_id    bigint NOT NULL,
  status         text NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued', 'running', 'review', 'approved', 'rejected', 'failed', 'paused')),
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  lease_until    timestamptz,
  stage          text,                                          -- brief, capture, voice, render, qc, review
  brief          jsonb CHECK (brief IS NULL OR jsonb_typeof(brief) = 'object'),
  qc             jsonb CHECK (qc IS NULL OR jsonb_typeof(qc) = 'object'),        -- technical checks (ffprobe)
  review         jsonb CHECK (review IS NULL OR jsonb_typeof(review) = 'object'), -- independent model review of the MP4
  iterations     integer NOT NULL DEFAULT 0 CHECK (iterations BETWEEN 0 AND 3),
  voice          text,                                          -- e.g. piper/da_DK-talesyntese-medium
  publish_ok     boolean NOT NULL DEFAULT false,                -- false while any asset's commercial rights are unverified
  publish_block  text,                                          -- why publish_ok is false
  error          text,
  decided_by     text,
  decided_note   text,
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (analysis_id, tenant_id) REFERENCES topic_analyses(id, tenant_id),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, analysis_id),
  -- a human decision is recorded with who and when
  CHECK (status NOT IN ('approved', 'rejected') OR (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  -- nothing may be approved while its rights are unverified
  CHECK (status <> 'approved' OR publish_ok)
);

-- Rendered MP4 versions (one per QC iteration). Kept in Postgres for now: small (< 25 MB), tenant
-- isolated by the same RLS, and backed up with the rest of the database.
CREATE TABLE IF NOT EXISTS video_files (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL,
  job_id      bigint NOT NULL,
  version     integer NOT NULL CHECK (version BETWEEN 1 AND 3),
  mime        text NOT NULL DEFAULT 'video/mp4' CHECK (mime = 'video/mp4'),
  bytes       bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1000 AND 26214400),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  duration_s  numeric(6,2) NOT NULL,
  width       integer NOT NULL,
  height      integer NOT NULL,
  script      jsonb NOT NULL CHECK (jsonb_typeof(script) = 'object'),   -- exact narration/scenes rendered
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (job_id, tenant_id) REFERENCES video_jobs(id, tenant_id),
  UNIQUE (job_id, version)
);

CREATE INDEX IF NOT EXISTS video_jobs_queue_idx ON video_jobs (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS video_files_job_idx  ON video_files (tenant_id, job_id, version DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['video_jobs','video_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true))$p$, t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'origin_app') THEN
    GRANT SELECT, INSERT, UPDATE ON video_jobs, video_files TO origin_app;
    GRANT USAGE, SELECT ON SEQUENCE video_jobs_id_seq, video_files_id_seq TO origin_app;
  END IF;
END $$;

COMMIT;
