-- Rollback of 006: removes only what 006 created.
BEGIN;
DROP TABLE IF EXISTS video_files;
DROP TABLE IF EXISTS video_jobs;
ALTER TABLE topic_analyses DROP CONSTRAINT IF EXISTS topic_analyses_id_tenant_key;
COMMIT;
