-- Rollback of 005: removes only what 005 created.
BEGIN;
DROP TABLE IF EXISTS topic_analyses;
DROP TABLE IF EXISTS radar_runs;
DROP TABLE IF EXISTS topic_signals;
COMMIT;
