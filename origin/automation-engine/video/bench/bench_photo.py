"""Benchmark 2: realistic portrait -> Danish voice -> full-face animation. Cheap checks first; each stage is its own
process with a timeout, plus one overall deadline. Artifacts go to OUT_DIR/photo; earlier results are kept."""
import base64, hashlib, json, os, pathlib, resource, shutil, subprocess, sys, threading, time

ROOT = pathlib.Path(os.environ.get("OUT_DIR", "/out")); OUT = ROOT / "photo"; OUT.mkdir(parents=True, exist_ok=True)
marker = ROOT / f"ran_{os.environ.get('RAILWAY_DEPLOYMENT_ID', 'local')}"
try: marker.touch(exist_ok=False)
except FileExistsError:
    print("BENCH already ran for this deployment; exiting without doing any work", flush=True); sys.exit(0)

def export():
    """Print the synthetic artifacts to this service's own log (no new credentials needed)."""
    want = os.environ.get("EXPORT_FILES", "").split()          # empty = everything
    for f in sorted([*OUT.glob("*.jpg"), *OUT.glob("*.mp4")]):
        if want and f.name not in want: continue
        raw = f.read_bytes(); b = base64.b64encode(raw).decode(); parts = [b[i:i + 6000] for i in range(0, len(b), 6000)]
        for i, c in enumerate(parts):
            print(f"B64 {f.name} {i} {len(parts)} {hashlib.sha256(raw).hexdigest()} {c}", flush=True); time.sleep(0.12)   # faster output lost log lines
    print("EXPORT done", flush=True)
if os.environ.get("EXPORT_ONLY") == "1":                # no generation: measure the saved clips again, then export
    time.sleep(10)
    if (OUT / "summary.json").exists(): print("SAVED " + json.dumps(json.loads((OUT / "summary.json").read_text())[-2:]), flush=True)
    print("FILES " + json.dumps(sorted(f"{f.name}:{f.stat().st_size}" for f in OUT.iterdir())), flush=True)
    clips = sorted(OUT.glob("talk_*.mp4"))
    if clips and subprocess.run([sys.executable, "fetch.py", "ditto"], timeout=600).returncode == 0:
        for c in clips: subprocess.run([sys.executable, "ditto.py", "sync", str(c)], timeout=300)
    export(); sys.exit(0)
for old in OUT.glob("*"):                              # portraits are expensive (about 26 min) and are reused
    if not old.name.startswith("portrait_"): old.unlink()

DEADLINE = time.time() + 65 * 60
CPU_S, GB_S = 20 / (30 * 86400), 10 / (30 * 86400)     # Railway list prices: $20/vCPU-month, $10/GB-month
VOICE = "A Danish woman in her early thirties, warm, natural and relaxed, talking casually to a friend"
TEXT = "Hvor mange kunder glemte I at følge op på i sidste uge? Ved I det egentlig?"
PROMPT = ("Candid vertical smartphone photo of a fictional ordinary Danish woman, age 33, light brown shoulder-length hair tucked "
  "behind one ear, light freckles, natural skin texture with visible pores and small imperfections, no heavy makeup. She is framed "
  "from the waist up, her head fairly small in the frame and fully visible with space above it, facing the camera straight on, "
  "looking into the lens with a relaxed friendly expression, lips gently closed. She wears a plain oatmeal knitted sweater, arms down, "
  "hands out of frame. Background: a real lived-in small home office with a wooden shelf, a plant and a desk lamp, slightly messy, "
  "soft daylight from a window on the left. Shot on a phone held at arm's length on a stand, deep focus, realistic unedited colours, "
  "slight sensor noise. No text, no logos.")
summary, failed = [], False

def rss_gb(pid):
    try: return next(int(l.split()[1]) for l in open(f"/proc/{pid}/status") if l.startswith("RssAnon")) / 1048576
    except (OSError, StopIteration): return 0.0

def stage(name, minutes, *cmd, log=None):
    limit = min(minutes * 60, DEADLINE - time.time())
    if limit < 30:
        r = {"stage": name, "exit": "skipped: overall deadline"}; print("RESULT " + json.dumps(r), flush=True); summary.append(r); return False
    t, before = time.time(), resource.getrusage(resource.RUSAGE_CHILDREN)
    p = subprocess.Popen(list(cmd), stdout=open(log, "w") if log else None, stderr=subprocess.STDOUT if log else None)
    samples, stop = [], threading.Event()
    def watch():
        while not stop.wait(0.5): samples.append(rss_gb(p.pid))
    th = threading.Thread(target=watch, daemon=True); th.start()
    try: rc = p.wait(timeout=limit)
    except subprocess.TimeoutExpired: p.kill(); p.wait(); rc = "timeout"
    stop.set(); th.join()
    after, wall = resource.getrusage(resource.RUSAGE_CHILDREN), time.time() - t
    cpu = after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime
    avg = sum(samples) / max(1, len(samples))
    r = {"stage": name, "exit": rc, "wall_s": round(wall, 1), "cpu_s": round(cpu, 1), "avg_vcpu": round(cpu / wall, 1),
         "peak_anon_gb": round(max(samples or [0]), 2), "cost_usd": round(cpu * CPU_S + avg * wall * GB_S, 5)}
    if rc == -9: r["hint"] = "killed (SIGKILL): most likely out of memory"
    print("RESULT " + json.dumps(r), flush=True); summary.append(r)
    if log and rc != 0: print("LOGTAIL " + open(log, errors="replace").read()[-2500:], flush=True)
    return rc == 0

def must(ok, why):
    if not ok: raise RuntimeError(why)

PY = sys.executable
try:
    must(stage("fetch ditto", 10, PY, "fetch.py", "ditto"), "ditto download")
    must(stage("ditto check", 5, PY, "ditto.py", "check"), "ditto does not run on this CPU")
    # The file name includes the prompt hash, so a changed prompt never reuses an old face.
    key = hashlib.sha256(PROMPT.encode()).hexdigest()[:8]
    portraits = []
    for seed in (11,):                          # measured: about 190 s per step, 8 steps, 4.3 GB
        keep = OUT / f"portrait_{seed}_{key}.png"
        if keep.exists():
            print(f"REUSE {keep.name}", flush=True); portraits.append((seed, str(keep))); continue
        must(stage("fetch image", 15, PY, "fetch.py", "image"), "image model download")
        png = f"/tmp/portrait_{seed}.png"
        if stage(f"portrait {seed}", 40, "sd-cli", "--diffusion-model", "/tmp/image/z_image_turbo-Q4_0.gguf",
                 "--llm", "/tmp/image/Qwen3-4B-Q4_K_M.gguf", "--vae", "/tmp/image/ae.safetensors", "--params-backend", "disk",
                 "--vae-tiling", "--threads", "8", "--cfg-scale", "1.0", "--steps", "8", "-W", "864", "-H", "1536",
                 "--seed", str(seed), "-p", PROMPT, "-o", png, "-v", log=f"/tmp/sd_{seed}.log") and os.path.exists(png):
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", png, "-q:v", "2", str(OUT / f"portrait_{seed}.jpg")], check=True)
            part = keep.with_suffix(".part"); shutil.copyfile(png, part); part.rename(keep)   # never a half-written file
            portraits.append((seed, str(keep)))
    shutil.rmtree("/tmp/image", ignore_errors=True)
    must(portraits, "no portrait")
    # Same script and voice description; take b uses more synthesis steps.
    jobs = [{"id": "a", "seed": 42, "steps": 10}, {"id": "b", "seed": 7, "steps": 25}]
    for j in jobs: j.update(text=TEXT, voice=VOICE, out=f"/tmp/voice_{j['id']}.wav")
    pathlib.Path("/tmp/jobs.json").write_text(json.dumps(jobs))
    done = [j for i, j in enumerate(jobs) if stage(f"tts {j['id']}", 15, PY, "tts.py", "/tmp/jobs.json", str(i))]
    shutil.rmtree("/tmp/hf", ignore_errors=True)
    must(done, "no voice")
    pathlib.Path("/tmp/jobs.json").write_text(json.dumps(done))
    best = done[0]
    if stage("asr", 10, PY, "asr.py", "/tmp/jobs.json", "medium", "/tmp/asr.json"):
        wer = json.loads(pathlib.Path("/tmp/asr.json").read_text())
        best = min(done, key=lambda j: wer[j["id"]]["wer"])
    print(f"PICK voice {best['id']}", flush=True)
    shutil.rmtree("/tmp/hf", ignore_errors=True)
    # Both portraits get the same voice, so only the face differs.
    ok = [stage(f"ditto {seed}", 25, PY, "ditto.py", "render", png, best["out"], str(OUT / f"talk_{seed}.mp4")) for seed, png in portraits]
    for j in done:   # an audio-only file for each take, so a person can compare the voices
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=320x320:r=5", "-i", j["out"], "-shortest",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", str(OUT / f"voice_{j['id']}.mp4")], check=True)
    failed = not all(ok)
except Exception as e:
    failed = True; print(f"STOPPED {type(e).__name__}: {e}", flush=True)
finally:
    (OUT / "summary.json").write_text(json.dumps(summary, indent=1))
    for d in ("/tmp/hf", "/tmp/image", "/tmp/ditto"): shutil.rmtree(d, ignore_errors=True)
    print("SUMMARY " + json.dumps({"ok": not failed, "total_cost_usd": round(sum(s.get("cost_usd", 0) for s in summary), 4),
          "files": sorted(f"{f.name}:{f.stat().st_size}" for f in OUT.iterdir())}), flush=True)
    export()
sys.exit(0)   # failures are reported in SUMMARY, never through an exit code that triggers a restart
