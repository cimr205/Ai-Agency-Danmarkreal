"""Build-time check of edit.py: both kinds of scene, synthetic picture and sound, then ffprobe on the result."""
import json, os, subprocess, sys, tempfile
import cv2, numpy as np, soundfile as sf

d = tempfile.mkdtemp(); n, sr = 50, 48000
t = np.arange(n * sr // 25) / sr
sf.write(f"{d}/a.wav", (0.2 * np.sin(2 * np.pi * 220 * t) * (0.6 + 0.4 * np.sin(6 * t))).astype("float32"), sr)
os.makedirs(f"{d}/shot")
for i in range(n): cv2.imwrite(f"{d}/shot/{i:05d}.jpg", np.full((1920, 1080, 3), 2 * i, np.uint8))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"testsrc=s=1080x1920:r=25:d={n / 25}", "-pix_fmt", "yuv420p", f"{d}/c.mp4"], check=True)
base = {"wav": f"{d}/a.wav", "frames": n, "text": "Prøve på æøå.", "words": [["Prøve", .1, .5], ["på", .5, .8], ["æøå", .8, 1.4]]}
json.dump([{**base, "kind": "creator", "clip": f"{d}/c.mp4", "zoom": 1.05, "card": "test"}, {**base, "kind": "site", "dir": f"{d}/shot"}], open(f"{d}/t.json", "w"))
for style in ("clean", "home"):
    subprocess.run([sys.executable, "edit.py", f"{d}/t.json", f"{d}/o.mp4"], check=True, env={**os.environ, "EDIT_STYLE": style})
    p = json.loads(subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", f"{d}/o.mp4"], capture_output=True, check=True).stdout)
    got = [(s["codec_name"], s.get("width"), s.get("channels"), s["duration"]) for s in p["streams"]]
    print("SMOKE", got); assert {"h264", "aac"} == {g[0] for g in got} and all(abs(float(g[3]) - 4) < .1 for g in got)
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", f"{d}/o.mp4", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    print("SMOKE", float(log[log.rindex("I:") + 2:].split()[0]), float(log[log.rindex("Peak:") + 5:].split()[0]))   # same parsing as render.py
