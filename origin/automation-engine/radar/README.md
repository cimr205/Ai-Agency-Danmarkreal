# ORIGIN Trend Radar

Runs around the clock and finds B2B topics that can become short videos for AI Agency Danmark.

1. **Collect.** Every 30 minutes it reads public sources: Google Trends RSS for DK and US, and the official Hacker News API.
2. **Analyse.** Each new topic goes to **Ollama** (`qwen3.5:4b`). The model returns B2B relevance, viral potential, brand fit and risk, plus an angle, a Danish and an English hook, and a short outline.
3. **Decide.** Priority and decision (`pursue`, `watch`, `skip`) are computed deterministically in `radar.mjs`, not by the model.
4. **Log.** Each step is written to `radar_runs`. The local dashboard (`tools/dashboard`) shows the runs, the ideas and the latest topics.

It never publishes. Video production and posting stay manual until TikTok approves `video.publish`.

## Files
- `radar.mjs`: pure logic (parsing, prompt, validation, decision). Tests: `node --test radar.test.mjs`
- `run.mjs`: one cycle (`--once`), a 24/7 loop (`--loop`) or a run without a database (`--dry-run`)
- `../sql/005_trend_radar.sql`: tables `topic_signals`, `topic_analyses`, `radar_runs`, with RLS and an origin_app grant. Rollback: `005_trend_radar.down.sql`. Test: `node ../tests/trend-radar-migration.mjs`
- `Dockerfile`: Railway service

## Deploy (Railway project `sunny-perception`)
1. Apply `sql/005_trend_radar.sql` as `postgres`, after a dry-run with `BEGIN; … ROLLBACK;`.
2. Set up the Ollama service.
   - Upgrade it to the latest image (`ollama/ollama:latest`).
   - Give it a volume at `/root/.ollama`.
   - **Remove its public domain.** Today it is open to the internet with no login.
   - Pull the model: `ollama pull qwen3.5:4b`
3. Create a new service, `trend-radar`, from this folder (Dockerfile). Set these variables:
   - `RADAR_DB_URL`: origin_app connection over the private network, using a Railway reference variable
   - `RADAR_TENANT`
   - `OLLAMA_URL=http://${{ollama.RAILWAY_PRIVATE_DOMAIN}}:11434`
   - `RADAR_MODEL=qwen3.5:4b`
   - `RADAR_INTERVAL_MIN=30`
4. Check that `radar_runs` gets new rows every 30 minutes and that the dashboard shows them.
