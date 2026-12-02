"""One ElevenLabs take -> 48 kHz mono WAV. usage: elevenlabs.py <text-file> <seed> <out.wav>
Reads ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID from the environment. The key is never printed."""
import json, os, subprocess, sys, urllib.error, urllib.request

MODEL = os.environ.get("ELEVENLABS_MODEL", "eleven_multilingual_v2")
text, seed, out = open(sys.argv[1], encoding="utf-8").read().strip(), int(sys.argv[2]), sys.argv[3]
key, voice = os.environ.get("ELEVENLABS_API_KEY", "").strip(), os.environ.get("ELEVENLABS_VOICE_ID", "").strip()
if not key or not voice: sys.exit("ELEVENLABS_API_KEY or ELEVENLABS_VOICE_ID is missing")

body = {"text": text, "model_id": MODEL, "seed": seed,
        "voice_settings": {"stability": 0.45, "similarity_boost": 0.8, "style": 0.15, "use_speaker_boost": True}}
req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128",
                             data=json.dumps(body).encode(), headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
try:
    with urllib.request.urlopen(req, timeout=120) as r: audio = r.read()
except urllib.error.HTTPError as e:
    sys.exit(f"ElevenLabs HTTP {e.code}: {e.read()[:400].decode('utf-8', 'replace')}")
mp3 = out + ".mp3"; open(mp3, "wb").write(audio)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", mp3, "-ac", "1", "-ar", "48000", out], check=True); os.remove(mp3)
print(f"ELEVENLABS ok model={MODEL} seed={seed} chars={len(text)} bytes={len(audio)}", flush=True)
