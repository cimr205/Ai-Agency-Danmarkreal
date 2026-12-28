#!/usr/bin/env bash
# The production project ref is defined in supabase/config.toml.
# Fail closed on missing, duplicate or invalid project_id values.
set -euo pipefail
config="${1:-supabase/config.toml}"
mapfile -t refs < <(sed -nE 's/^[[:space:]]*project_id[[:space:]]*=[[:space:]]*"([a-z0-9]{20})"[[:space:]]*$/\1/p' "$config")
if [[ ${#refs[@]} -ne 1 ]] || [[ $(grep -cE '^[[:space:]]*project_id[[:space:]]*=' "$config") -ne 1 ]]; then
  echo "Expected exactly one valid Supabase project_id in $config" >&2
  exit 1
fi
printf '%s\n' "${refs[0]}"
