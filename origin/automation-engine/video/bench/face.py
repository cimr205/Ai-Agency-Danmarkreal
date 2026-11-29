"""Audio -> visemes -> sprite-composited talking face -> 1080x1920 MP4. usage: face.py jobs.json

Compositing and viseme mapping are ported to offline Python from EMMA Skin (Copyright 2026 Ryan Chen,
Apache-2.0, github.com/ryanhuge/emma-skin @ 4e20e3d). Changed: fixed 30 fps frame clock instead of a
browser animation loop, seeded blinks, calibration measured on our own voice, and an AI label.
"""
import json, math, random, subprocess, sys, time
from math import gcd
import numpy as np, onnxruntime as ort, soundfile as sf
from PIL import Image
from scipy.signal import resample_poly

W, H, FPS, ART, S = 1080, 1920, 30, "/opt/emma/assets/emma/", 2.0   # S = sway scale (CSS px -> output px)
names = json.load(open("/opt/w2a/config.json"))["blendshape_names"]
IDX = {n: i for i, n in enumerate(names)}
so = ort.SessionOptions(); so.intra_op_num_threads = 8
net = ort.InferenceSession("/opt/w2a/wav2arkit_cpu.onnx", so, providers=["CPUExecutionProvider"])

def axes(wav):
    pcm, sr = sf.read(wav, dtype="float32", always_2d=True)
    pcm = pcm.mean(axis=1); g = gcd(16000, sr)
    x = np.ascontiguousarray(resample_poly(pcm, 16000 // g, sr // g).astype(np.float32))
    bs = net.run(None, {"audio_waveform": x[None, :]})[0][0]
    c = lambda n: bs[:, IDX[n]] if n in IDX else np.zeros(len(bs), np.float32)
    return len(pcm) / sr, {
        "openness": c("jawOpen") + .5 * c("mouthLowerDownLeft") + .5 * c("mouthLowerDownRight") - c("mouthClose"),
        "width": .5 * (c("mouthStretchLeft") + c("mouthStretchRight") + c("mouthSmileLeft") + c("mouthSmileRight")),
        "roundness": .5 * (c("mouthPucker") + c("mouthFunnel"))}

def load(manifest, folder):
    m = json.load(open(ART + manifest)); p = m["placement"]
    for s in m["sprites"]:
        s["img"] = Image.open(f"{ART}{folder}/{s['file']}").convert("RGBA").resize((p["w"], p["h"]), Image.LANCZOS)
    return m["sprites"], (p["x"], p["y"])

base = Image.open(ART + "base.png").convert("RGBA")
mouths, mpos = load("mouth-sprites.json", "mouth-sprites")
eyes, epos = load("eyes.json", "eyes")

def paint(im, sprites, pos, dist):
    a, b = sorted(sprites, key=dist)[:2]
    da, db = math.sqrt(dist(a)), math.sqrt(dist(b))
    im.alpha_composite(a["img"], pos)                       # nearest solid, runner-up faded over it
    w = 0 if da + db == 0 else da / (da + db)
    if w > 0.01:
        o = b["img"].copy(); o.putalpha(o.getchannel("A").point(lambda v: int(v * w))); im.alpha_composite(o, pos)

jobs = json.load(open(sys.argv[1]))
t0 = time.time(); data = {j["id"]: axes(j["out"]) for j in jobs}
cal = {k: tuple(np.percentile(np.concatenate([d[1][k] for d in data.values()]), [5, 99])) for k in ("openness", "width", "roundness")}
print("FACE " + json.dumps({"step": "visemes", "s": round(time.time() - t0, 2), "calibration": {k: [round(float(x), 4) for x in v] for k, v in cal.items()}}), flush=True)

for j in jobs:
    t0 = time.time(); dur, ax = data[j["id"]]
    tgt = {k: np.clip((v - cal[k][0]) / max(1e-6, cal[k][1] - cal[k][0]), 0, 1) for k, v in ax.items()}
    rng = random.Random(7); phase, nxt = 1.0, 900.0
    cur = {"openness": 0.0, "width": .3, "roundness": .2}
    label = "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='AI-genereret':fontsize=34:fontcolor=white@0.85:box=1:boxcolor=black@0.4:boxborderw=12:x=48:y=150"
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-i", j["out"], "-vf", label, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", "19",
        "-preset", "medium", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", "-shortest", j["mp4"]], stdin=subprocess.PIPE)
    scale = max(W / base.width, H / base.height)
    bx, by = (W - base.width * scale) / 2, (H - base.height * scale) * .22
    n = math.ceil(dur * FPS)
    for f in range(n):
        t = f * 1000 / FPS; i = min(f, len(tgt["openness"]) - 1)
        want = {"openness": .55 * float(tgt["openness"][i]) ** 2, "width": float(tgt["width"][i]), "roundness": float(tgt["roundness"][i])}
        for _ in range(2):                                  # the original eases at 60 Hz
            for k in cur: cur[k] += (want[k] - cur[k]) * .45
            if t > nxt: phase, nxt = 0.0, t + 2200 + rng.random() * 3600
            if phase < 1: phase = min(1.0, phase + .13)
        eye = 1 - phase / .35 if phase < .35 else (phase - .35) / .65
        im = base.copy()
        paint(im, eyes, epos, lambda s: (s["openness"] - eye) ** 2)
        paint(im, mouths, mpos, lambda s: ((s["openness"] - cur["openness"]) * 1.6) ** 2 + ((s["width"] - cur["width"]) * .7) ** 2 + ((s["roundness"] - cur["roundness"]) * .7) ** 2)
        sx = (math.sin(t / 3100) * 5 + math.sin(t / 1700) * 2) * S; sy = (math.cos(t / 2600) * 4 + math.sin(t / 900) * 1.5) * S
        z = (1 + math.sin(t / 3400) * .0022) * 1.02         # 2% overscan so sway never shows an edge
        r = math.radians(math.sin(t / 4300) * .5); co, si = math.cos(r) / z, math.sin(r) / z
        # Inverse map: output pixel -> un-rotated canvas -> base image.
        cx, cy = W / 2 + sx, H / 2 + sy
        A = (co / scale, si / scale, (-co * cx - si * cy + W / 2 - bx) / scale, -si / scale, co / scale, (si * cx - co * cy + H / 2 - by) / scale)
        ff.stdin.write(im.convert("RGB").transform((W, H), Image.AFFINE, A, Image.BICUBIC).tobytes())
    ff.stdin.close()
    if ff.wait(): raise SystemExit("ffmpeg failed")
    for k, frac in enumerate((.15, .4, .6, .85)):
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", str(dur * frac), "-i", j["mp4"], "-frames:v", "1", "-vf", "scale=540:-2", j["mp4"].replace(".mp4", f"_f{k}.jpg")], check=True)
    pr = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-print_format", "json", "-show_entries", "stream=codec_name,width,height,r_frame_rate,pix_fmt:format=duration,size", j["mp4"]]))
    print("FACE " + json.dumps({"step": "render", "id": j["id"], "frames": n, "s": round(time.time() - t0, 1), "x_realtime": round((time.time() - t0) / dur, 2),
                                "source_detail": f"{base.width}x{base.height} upscaled {scale:.2f}x", "probe": pr}), flush=True)
