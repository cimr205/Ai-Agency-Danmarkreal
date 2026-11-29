#!/bin/sh
# Builds a self-contained upload folder for benchmark 2, with Dockerfile.photo as the ONLY Dockerfile.
# Why: Railway did not apply railway.json on `railway up` (it built /Dockerfile and used restart ON_FAILURE).
set -eu
src=$(cd "$(dirname "$0")" && pwd); out=${1:?usage: stage-photo.sh <empty dir>}
mkdir -p "$out"
[ -z "$(ls -A "$out")" ] || { echo "not empty: $out" >&2; exit 1; }
cp "$src/Dockerfile.photo" "$out/Dockerfile"
for f in fetch.py tts.py asr.py ditto.py bench_photo.py; do cp "$src/$f" "$out/"; done
ls "$out"
