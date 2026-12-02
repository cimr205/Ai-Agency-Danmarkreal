"""Lip-sync before/after test on the approved creator. usage: lipsync_test.py
Same portrait, same audio, two Ditto settings ("before" = Ditto as is, "after" = DITTO_LIP_GAIN/DITTO_POSE_GAIN from
TEST_LIP_GAIN/TEST_POSE_GAIN). Speech styles: calm, excited, pauses, M/B/P closures, fast, slow (tempo-changed copies
of the M/B/P line), English. Scores every clip with SyncNet and the mouth/loudness proxy, builds a side-by-side
comparison video, and prints everything to the log. Publishes nothing."""
import base64, hashlib, json, os, pathlib, shutil, subprocess, sys, time
import numpy as np, soundfile as sf

ROOT = pathlib.Path(os.environ.get("OUT_DIR", "/out")); CACHE = ROOT / "ugc-cache"; OUT = ROOT / "lipsync-1"
marker = ROOT / f"ran_{os.environ.get('RAILWAY_DEPLOYMENT_ID', 'local')}"
try: marker.touch(exist_ok=False)
except FileExistsError: print("already ran for this deployment", flush=True); sys.exit(0)
OUT.mkdir(parents=True, exist_ok=True); CACHE.mkdir(exist_ok=True)
PY, FPS, SR = sys.executable, 25, 48000
FACE, VOICE = ROOT / "creator-1/portrait.png", ROOT / "creator-1/voice.wav"
GAIN = {"before": ("1", "1"), "after": (os.environ.get("TEST_LIP_GAIN", "1.5"), os.environ.get("TEST_POSE_GAIN", "1.4"))}
LINES = {
    "da_calm": "Jeg bruger ti minutter hver morgen på at gå mine kunder igennem. Det giver ro.",
    "da_excited": "I går lukkede vi tre nye kunder! Helt vildt, og det startede med én opfølgning!",
    "da_pauses": "Altså... jeg troede først, det var for svært. Men så prøvede jeg. Og det virkede.",
    "da_mbp": "Mange små bureauer bruger penge på møder, men glemmer at ringe tilbage bagefter.",
    "en": "Honestly, most small teams don't lose deals on price. They lose them because nobody followed up.",
}
TEMPO = {"da_fast": ("da_mbp", 1.3), "da_slow": ("da_mbp", 0.8)}
log = []
def say(**k): log.append(k); print("TEST " + json.dumps(k, ensure_ascii=False), flush=True)
def run(name, minutes, *cmd, env=None):
    t = time.time(); r = subprocess.run(list(map(str, cmd)), timeout=minutes * 60, env={**os.environ, **(env or {})})
    say(stage=name, exit=r.returncode, s=round(time.time() - t, 1))
    if r.returncode: raise RuntimeError(f"{name}: exit {r.returncode}")
def ff(*a): subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, a)], check=True)
h = lambda *p: hashlib.sha256("|".join(map(str, p)).encode()).hexdigest()[:12]

def trim(src, dst):
    """Same trimming as render.py: silence off both ends, whole 25 fps frames."""
    w, sr = sf.read(src, dtype="float32")
    if w.ndim > 1: w = w.mean(1)
    if sr != SR: w = np.interp(np.arange(int(len(w) * SR / sr)) * sr / SR, np.arange(len(w)), w).astype("float32")
    win = SR // 100; e = np.sqrt([np.mean(w[i:i + win] ** 2) for i in range(0, len(w) - win, win)])
    on = np.where(e > max(e.max() * 0.01, 1e-4))[0]
    w = w[max(0, on[0] * win - int(.06 * SR)):min(len(w), (on[-1] + 1) * win + int(.12 * SR))]
    per = SR // FPS; n = -(-(len(w) + int(.2 * SR)) // per)
    sf.write(dst, np.pad(w, (0, n * per - len(w))), SR); return n

def export():
    for f in sorted([*OUT.glob("*.jpg"), *OUT.glob("*.json"), *OUT.glob("*.mp4")], key=lambda f: (f.suffix == ".mp4", f.name)):
        if f.name.startswith("clip_"): continue
        raw = f.read_bytes(); b = base64.b64encode(raw).decode(); parts = [b[i:i + 6000] for i in range(0, len(b), 6000)]
        for i, c in enumerate(parts):
            print(f"B64 {f.name} {i} {len(parts)} {hashlib.sha256(raw).hexdigest()} {c}", flush=True); time.sleep(0.15)
    print("EXPORT done", flush=True)

try:
    vh = hashlib.sha256(VOICE.read_bytes()).hexdigest()
    wav = {}
    for k, text in LINES.items():
        out = CACHE / f"tts_{h('v1', vh, text, 7, 25)}.wav"
        if not out.exists():
            j = [{"id": k, "text": text, "seed": 7, "steps": 25, "reference": str(VOICE), "out": str(out) + ".part.wav"}]
            pathlib.Path("/tmp/one.json").write_text(json.dumps(j)); run(f"voice {k}", 12, PY, "tts.py", "/tmp/one.json", 0)
            pathlib.Path(str(out) + ".part.wav").rename(out)
        wav[k] = f"/tmp/{k}.wav"; say(line=k, seconds=trim(out, wav[k]) / FPS)
    shutil.rmtree("/tmp/hf", ignore_errors=True)
    for k, (src, tempo) in TEMPO.items():
        ff("-i", wav[src], "-af", f"atempo={tempo}", "-ar", SR, "-ac", 1, f"/tmp/{k}_raw.wav")
        wav[k] = f"/tmp/{k}.wav"; say(line=k, seconds=trim(f"/tmp/{k}_raw.wav", wav[k]) / FPS, tempo=tempo)

    run("fetch ditto", 10, PY, "fetch.py", "ditto")
    clips = {}
    for k in wav:
        for tag, (lip, pose) in GAIN.items():
            c = OUT / f"clip_{k}_{tag}.mp4"
            run(f"ditto {k} {tag}", 12, PY, "ditto.py", "render", FACE, wav[k], c, env={"DITTO_RAW": "1", "DITTO_LIP_GAIN": lip, "DITTO_POSE_GAIN": pose})
            sj = c.with_name(c.stem + "_sync.json"); clips[(k, tag)] = c
            if sj.exists(): say(clip=c.name, proxy=json.loads(sj.read_text()))
            for still in OUT.glob(c.stem + "_f*.jpg"): still.unlink()

    r = subprocess.run([PY, "syncnet.py", *map(str, clips.values())], capture_output=True, text=True, timeout=1200)
    sn = [json.loads(l[8:]) for l in r.stdout.splitlines() if l.startswith("SYNCNET ")]
    for x in sn: say(syncnet=x)
    if r.returncode: say(syncnet_stderr=r.stderr[-1500:])

    # Side by side, phone size: before | after, each 540x960, the test name on top.
    parts = []
    for k in wav:
        p = f"/tmp/cmp_{k}.mp4"
        lab = lambda t, x: f"drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='{t}':fontsize=34:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10:x={x}:y=40"
        ff("-i", clips[(k, "before")], "-i", clips[(k, "after")], "-filter_complex",
           f"[0:v]scale=540:960,setsar=1[a];[1:v]scale=540:960,setsar=1[b];[a][b]hstack,{lab('FØR', 40)},{lab('EFTER', 580)},"
           f"drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='{k}':fontsize=30:fontcolor=yellow:box=1:boxcolor=black@0.6:boxborderw=8:x=(w-tw)/2:y=h-80,fps=25,format=yuv420p[v]",
           "-map", "[v]", "-map", "1:a", "-c:v", "libx264", "-crf", 22, "-c:a", "aac", "-ar", 48000, "-ac", 2, p)
        parts.append(p)
        ff("-ss", "1.5", "-i", p, "-frames:v", 1, "-q:v", 3, OUT / f"cmp_{k}.jpg")
    pathlib.Path("/tmp/list.txt").write_text("".join(f"file '{p}'\n" for p in parts))
    ff("-f", "concat", "-safe", 0, "-i", "/tmp/list.txt", "-c", "copy", "-movflags", "+faststart", OUT / "lipsync-compare.mp4")
    say(done=True, compare_mb=round((OUT / "lipsync-compare.mp4").stat().st_size / 1048576, 2))
except Exception as e:
    say(stopped=f"{type(e).__name__}: {e}")
finally:
    (OUT / "lipsync-report.json").write_text(json.dumps({"gains": GAIN, "lines": LINES, "tempo": TEMPO, "log": log}, indent=1, ensure_ascii=False))
    shutil.rmtree("/tmp/ditto", ignore_errors=True)
    export()
