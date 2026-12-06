#!/bin/sh
# Builds a self-contained upload folder whose only Dockerfile is ugc/Dockerfile (Railway ignored railway.json on `railway up`).
set -eu
src=$(cd "$(dirname "$0")" && pwd); out=${1:?usage: stage.sh <empty dir>}
mkdir -p "$out"
[ -z "$(ls -A "$out")" ] || { echo "not empty: $out" >&2; exit 1; }
for f in Dockerfile footage.py edit.py render.py smoke.py demo.json elevenlabs.py syncnet.py lipsync_test.py testset.py timeline.py quality.py hpe_test.py; do cp "$src/$f" "$out/"; done
for f in fetch.py tts.py asr.py ditto.py; do cp "$src/../bench/$f" "$out/"; done
cp -R "$src/tests" "$out/"
ls "$out"
