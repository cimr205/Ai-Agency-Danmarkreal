"""Human Performance Engine v1 test (CPU, Ditto). usage: hpe_test.py
A = Ditto as is, B = lip gain 1.5 / pose gain 1.4 (both from lipsync test 1, reused from the volume),
C = Ditto driven by the AudioPerformanceTimeline: whole-face expression (DITTO_FACE_MIX) + per-frame emotion from the
voice (DITTO_EMO_SEQ), no artificial gain. Same portrait and same audio for A, B and C.
Every clip goes through the quality gate (SyncNet, p/b/m closure, pause behaviour, expressiveness, jitter, identity).
Output: hpe-compare.mp4 (A | B | C side by side), stills, hpe-report.json. Publishes nothing."""
import base64, hashlib, json, os, pathlib, shutil, subprocess, sys, time
import numpy as np

ROOT = pathlib.Path(os.environ.get("OUT_DIR", "/out")); CACHE = ROOT / "ugc-cache"; PREV = ROOT / "lipsync-1"; OUT = ROOT / os.environ.get("HPE_OUT", "hpe-1")
marker = ROOT / f"ran_{os.environ.get('RAILWAY_DEPLOYMENT_ID', 'local')}"
try: marker.touch(exist_ok=False)
except FileExistsError: print("already ran for this deployment", flush=True); sys.exit(0)
OUT.mkdir(parents=True, exist_ok=True)
PY, FACE, VOICE = sys.executable, ROOT / "creator-1/portrait.png", ROOT / "creator-1/voice.wav"
FACE_MIX = os.environ.get("HPE_FACE_MIX", "0.6")
import testset as L               # same lines, same cached voices, same trimming as lipsync test 1
log = []
def say(**k): log.append(k); print("HPE " + json.dumps(k, ensure_ascii=False), flush=True)
def run(name, minutes, *cmd, env=None, out=None):
    t = time.time()
    r = subprocess.run(list(map(str, cmd)), timeout=minutes * 60, env={**os.environ, **(env or {})}, capture_output=out is not None, text=True)
    say(stage=name, exit=r.returncode, s=round(time.time() - t, 1))
    if r.returncode: raise RuntimeError(f"{name}: exit {r.returncode} {(r.stderr or '')[-600:]}")
    return r.stdout if out else None

def export():
    for f in sorted([*OUT.glob("*.jpg"), *OUT.glob("*.json"), *OUT.glob("*.mp4")], key=lambda f: (f.suffix == ".mp4", f.name)):
        if f.name.startswith("clip_"): continue
        raw = f.read_bytes(); b = base64.b64encode(raw).decode(); parts = [b[i:i + 6000] for i in range(0, len(b), 6000)]
        for i, c in enumerate(parts):
            print(f"B64 {f.name} {i} {len(parts)} {hashlib.sha256(raw).hexdigest()} {c}", flush=True); time.sleep(0.15)
    print("EXPORT done", flush=True)

result = {"face_mix": FACE_MIX, "lines": {}, "quality": {}}
try:
    # 1. The same audio as lipsync test 1 (cached voices; fast/slow are tempo copies of da_mbp).
    vh = hashlib.sha256(VOICE.read_bytes()).hexdigest(); wav = {}
    for k, text in L.LINES.items():
        src = CACHE / f"tts_{L.h('v1', vh, text, 7, 25)}.wav"
        if not src.exists(): raise RuntimeError(f"cached voice for {k} missing")
        wav[k] = f"/tmp/{k}.wav"; L.trim(src, wav[k])
    for k, (src, tempo) in L.TEMPO.items():
        L.ff("-i", wav[src], "-af", f"atempo={tempo}", "-ar", L.SR, "-ac", 1, f"/tmp/{k}_raw.wav"); wav[k] = f"/tmp/{k}.wav"; L.trim(f"/tmp/{k}_raw.wav", wav[k])
    text = {**L.LINES, **{k: L.LINES[s] for k, (s, _) in L.TEMPO.items()}}
    only = os.environ.get("HPE_LINES", "").split()          # optional subset, e.g. "da_calm da_excited"
    if only: wav = {k: v for k, v in wav.items() if k in only}

    # 2. Words (recogniser) -> AudioPerformanceTimeline per line, plus the speaker baseline from the approved voice.
    jobs = [{"id": k, "text": text[k], "out": wav[k], "lang": "en" if k == "en" else "da"} for k in wav]
    pathlib.Path("/tmp/asr_jobs.json").write_text(json.dumps(jobs))
    run("speech recognition", 12, PY, "asr.py", "/tmp/asr_jobs.json", "medium", "/tmp/asr.json")
    heard = json.loads(pathlib.Path("/tmp/asr.json").read_text())
    run("speaker baseline", 5, PY, "timeline.py", "baseline", VOICE, "/tmp/baseline.json")
    tl = {}
    for k in wav:
        pathlib.Path(f"/tmp/w_{k}.json").write_text(json.dumps({"words": heard[k]["words"], "text": text[k]}))
        o = run(f"timeline {k}", 6, PY, "timeline.py", "build", wav[k], f"/tmp/w_{k}.json", OUT / f"tl_{k}.json", "/tmp/baseline.json", out=True)
        for line in o.splitlines():
            if line.startswith("TIMELINE "): result["lines"][k] = json.loads(line[9:]); say(timeline=k, **result["lines"][k])
        tl[k] = OUT / f"tl_{k}.json"
    shutil.rmtree("/tmp/hf", ignore_errors=True)

    # 3. C clips. A and B are the clips from lipsync test 1 (same portrait, same audio files, same trimming).
    run("fetch ditto", 10, PY, "fetch.py", "ditto")
    clips = {}
    for k in wav:
        a, b = PREV / f"clip_{k}_before.mp4", PREV / f"clip_{k}_after.mp4"
        if not (a.exists() and b.exists()): raise RuntimeError(f"A/B clip for {k} missing on the volume")
        c = OUT / f"clip_{k}_C.mp4"
        run(f"ditto {k} C", 12, PY, "ditto.py", "render", FACE, wav[k], c,
            env={"DITTO_RAW": "1", "DITTO_FACE_MIX": FACE_MIX, "DITTO_EMO_SEQ": str(tl[k])[:-5] + ".emo.npy"})
        for s in OUT.glob(c.stem + "_f*.jpg"): s.unlink()
        clips[k] = {"A": a, "B": b, "C": c}

    # 4. Quality gate on all 21 clips.
    args = [str(x) for k in clips for v in ("A", "B", "C") for x in (clips[k][v], tl[k])]
    o = run("quality gate", 30, PY, "quality.py", *args, out=True)
    for line in o.splitlines():
        if line.startswith("QUALITY "):
            q = json.loads(line[8:]); result["quality"][q["clip"]] = q
            say(quality=q["clip"], status=q["status"], why=q.get("why"), sync=q.get("sync"), closure=q.get("closure_rate"),
                silence=q.get("silence_motion_ratio"), face=q.get("face"), jitter=q.get("jitter"), identity=q.get("identity_drift_p95"))

    # 5. A | B | C side by side at phone size (360x640 each), with the line name.
    font = "fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    lab = lambda t, x: f"drawtext={font}:text='{t}':fontsize=30:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8:x={x}:y=30"
    parts = []
    for k in clips:
        p = f"/tmp/hpe_{k}.mp4"
        L.ff("-i", clips[k]["A"], "-i", clips[k]["B"], "-i", clips[k]["C"], "-filter_complex",
             "[0:v]scale=360:640,setsar=1[a];[1:v]scale=360:640,setsar=1[b];[2:v]scale=360:640,setsar=1[c];[a][b][c]hstack=3,"
             f"{lab('A', 20)},{lab('B', 380)},{lab('C', 740)},drawtext={font}:text='{k}':fontsize=28:fontcolor=yellow:box=1:boxcolor=black@0.6:boxborderw=8:x=(w-tw)/2:y=h-60,fps=25,format=yuv420p[v]",
             "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-crf", 21, "-c:a", "aac", "-ar", 48000, "-ac", 2, p)
        parts.append(p); L.ff("-ss", "1.5", "-i", p, "-frames:v", 1, "-q:v", 3, OUT / f"hpe_{k}.jpg")
    pathlib.Path("/tmp/hpe_list.txt").write_text("".join(f"file '{p}'\n" for p in parts))
    L.ff("-f", "concat", "-safe", 0, "-i", "/tmp/hpe_list.txt", "-c", "copy", "-movflags", "+faststart", OUT / "hpe-compare.mp4")
    say(done=True, mb=round((OUT / "hpe-compare.mp4").stat().st_size / 1048576, 2))
except Exception as e:
    say(stopped=f"{type(e).__name__}: {e}")
finally:
    (OUT / "hpe-report.json").write_text(json.dumps({**result, "log": log}, indent=1, ensure_ascii=False))
    shutil.rmtree("/tmp/ditto", ignore_errors=True)
    export()
