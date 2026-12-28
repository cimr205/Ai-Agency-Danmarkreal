#!/usr/bin/env bash
# One scheduled call to the sales engine. Usage: journey-tick.sh journeys|calendar|maintain
set -euo pipefail
PROJECT_REF=$(bash scripts/supabase-project-ref.sh)
test -n "$WORKFLOW_DRAIN_SECRET"
curl --fail-with-body --silent --show-error \
  --connect-timeout 10 --max-time 150 \
  -H "Authorization: Bearer $WORKFLOW_DRAIN_SECRET" \
  -H "Content-Type: application/json" \
  --data "{\"task\":\"$1\"}" \
  "https://${PROJECT_REF}.supabase.co/functions/v1/journey-tick"
