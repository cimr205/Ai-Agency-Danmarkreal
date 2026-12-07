"""Job JSON -> finished 1080x1920 video. usage: render.py job.json
facts check -> voice takes -> speech recognition picks a take -> creator clips + website footage -> edit -> QA -> export.
Expensive results are cached on the volume by content hash, so a rerun only redoes what changed. Publishes nothing."""
import base64, hashlib, json, os, pathlib, resource, shutil, subprocess, sys, threading, time
import numpy as np, soundfile as sf

ROOT = pathlib.Path(os.environ.get("OUT_DIR", "/out")); CACHE = ROOT / "ugc-cache"; CACHE.mkdir(parents=True, exist_ok=True)
marker = ROOT / f"ran_{os.environ.get('RAILWAY_DEPLOYMENT_ID', 'local')}"
try: marker.touch(exist_ok=False)
except FileExistsError:
    print("UGC already ran for this deployment; exiting without doing any work", flush=True); sys.exit(0)

JOB = json.load(open(sys.argv[1])); JOB["id"] = os.environ.get("UGC_JOB_ID", "").strip() or JOB["id"]; DIR = ROOT / JOB["id"]; DIR.mkdir(exist_ok=True)
MP4 = DIR / f"{JOB['id']}.mp4"
FPS, SR, PY = 25, 48000, sys.executable
DEADLINE = time.time() + 80 * 60
CPU_S, GB_S = 20 / (30 * 86400), 10 / (30 * 86400)     # Railway list prices
TAKES = ((42, 10), (7, 25))                            # (seed, steps)
MAX_WER = 0.34                                         # brand names are often misheard, so this is not 0
summary, report = [], {"job": JOB["id"], "publish_ok": False, "edit_style": os.environ.get("EDIT_STYLE", "clean"),
                   "ditto_gain": {"lip": os.environ.get("DITTO_LIP_GAIN", "1"), "pose": os.environ.get("DITTO_POSE_GAIN", "1")}}
digest = lambda *parts: hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()[:12]
file_hash = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()

def export():
    """Print the synthetic results to this service's own log. EXPORT_FILES limits it; EXPORT_FROM resumes at a chunk."""
    want, first = os.environ.get("EXPORT_FILES", "").split(), int(os.environ.get("EXPORT_FROM", "0"))
    for f in sorted([*DIR.glob("*.jpg"), *DIR.glob("*.json"), *DIR.glob("*.mp4")], key=lambda f: (f.suffix == ".mp4", f.name)):
        if want and f.name not in want: continue
        raw = f.read_bytes(); b = base64.b64encode(raw).decode(); parts = [b[i:i + 6000] for i in range(0, len(b), 6000)]
        for i, c in enumerate(parts):
            if i < first: continue
            print(f"B64 {f.name} {i} {len(parts)} {hashlib.sha256(raw).hexdigest()} {c}", flush=True); time.sleep(0.15)
    print("EXPORT done", flush=True)
if os.environ.get("EXPORT_ONLY") == "1":
    time.sleep(10); export(); sys.exit(0)

def rss_gb(pid):
    try: return next(int(l.split()[1]) for l in open(f"/proc/{pid}/status") if l.startswith("RssAnon")) / 1048576
    except (OSError, StopIteration): return 0.0

def stage(name, minutes, *cmd):
    limit = min(minutes * 60, DEADLINE - time.time())
    if limit < 30: raise RuntimeError(f"{name}: overall deadline")
    t, before = time.time(), resource.getrusage(resource.RUSAGE_CHILDREN)
    p = subprocess.Popen(list(cmd)); samples, stop = [], threading.Event()
    def watch():
        while not stop.wait(0.5): samples.append(rss_gb(p.pid))
    th = threading.Thread(target=watch, daemon=True); th.start()
    try: rc = p.wait(timeout=limit)
    except subprocess.TimeoutExpired: p.kill(); p.wait(); rc = "timeout"
    stop.set(); th.join()
    after, wall = resource.getrusage(resource.RUSAGE_CHILDREN), time.time() - t
    cpu = after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime
    r = {"stage": name, "exit": rc, "wall_s": round(wall, 1), "cpu_s": round(cpu, 1), "peak_anon_gb": round(max(samples or [0]), 2),
         "cost_usd": round(cpu * CPU_S + sum(samples) / max(1, len(samples)) * wall * GB_S, 5)}
    print("RESULT " + json.dumps(r), flush=True); summary.append(r)
    if rc != 0: raise RuntimeError(f"{name}: exit {rc}")

def cached(path, make):
    """Run make(tmp) once; the result only gets its final name when it is complete."""
    if path.exists(): print(f"REUSE {path.name}", flush=True); return path
    tmp = path.with_name("part_" + path.name); make(tmp); tmp.rename(path); return path

def ff(*a): subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, a)], check=True)
def ffout(*a): return subprocess.run(list(map(str, a)), capture_output=True, text=True, check=True)

def whole_frames(src, dst):
    """Trim silence at both ends, keep short natural pauses, and make the length an exact number of video frames."""
    w, sr = sf.read(src, dtype="float32")
    if w.ndim > 1: w = w.mean(1)
    if sr != SR: raise RuntimeError(f"unexpected sample rate {sr}")
    win = SR // 100; e = np.sqrt([np.mean(w[i:i + win] ** 2) for i in range(0, len(w) - win, win)])
    on = np.where(e > max(e.max() * 0.01, 1e-4))[0]
    w = w[max(0, on[0] * win - int(.06 * SR)):min(len(w), (on[-1] + 1) * win + int(.12 * SR))]
    fade = np.linspace(0, 1, int(.01 * SR), dtype="float32"); w[:len(fade)] *= fade; w[-len(fade):] *= fade[::-1]
    per = SR // FPS; n = -(-(len(w) + int(.2 * SR)) // per)
    sf.write(dst, np.pad(w, (0, n * per - len(w))), SR); return n

def qa():
    p = json.loads(ffout("ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", MP4).stdout)
    v = next(s for s in p["streams"] if s["codec_type"] == "video"); a = next(s for s in p["streams"] if s["codec_type"] == "audio")
    log = ffout("ffmpeg", "-hide_banner", "-nostats", "-i", MP4, "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-").stderr
    lufs = float(log[log.rindex("I:") + 2:].split()[0]); peak = float(log[log.rindex("Peak:") + 5:].split()[0])
    d = float(p["format"]["duration"]); size = MP4.stat().st_size; head = MP4.read_bytes()[:262144]
    got = {"size": f"{v['width']}x{v['height']}", "video": v["codec_name"], "pix_fmt": v["pix_fmt"], "fps": v["r_frame_rate"], "audio": a["codec_name"],
           "rate": a["sample_rate"], "duration_s": round(d, 2), "av_gap_s": round(abs(float(v["duration"]) - float(a["duration"])), 3),
           "lufs": lufs, "true_peak_db": peak, "mb": round(size / 1048576, 2)}
    checks = {"format": (got["size"], got["video"], got["pix_fmt"], got["fps"], got["audio"], got["rate"]) == ("1080x1920", "h264", "yuv420p", "25/1", "aac", "48000"),
              "length_20_30s": 20 <= d <= 30, "audio_video_length": got["av_gap_s"] <= 0.1, "loudness": -16 <= lufs <= -12, "no_clipping": peak <= -0.5,
              "under_25_mb": size <= 25 * 1048576, "faststart": b"moov" in head}
    return got, checks

ok = False
try:
    # The approved creator: copied once, never overwritten.
    c = JOB["creator"]; kit = ROOT / c["id"]; kit.mkdir(exist_ok=True)
    face = cached(kit / "portrait.png", lambda t: shutil.copyfile(c["portrait"], t))
    voice = cached(kit / "voice.wav", lambda t: ff("-i", c["voice"], "-vn", "-ac", "1", "-ar", SR, t))
    fh, vh = file_hash(face), file_hash(voice); report["creator"] = {"portrait": fh, "voice": vh}

    stage("claims on live site", 4, PY, "footage.py", "facts", sys.argv[1])

    # Voice: the approved recording where the text is the same; otherwise two takes in the same voice.
    jobs, ENGINE = [], os.environ.get("TTS_ENGINE", "voxcpm")
    report["tts"] = {"engine": ENGINE, "voice_id": os.environ.get("ELEVENLABS_VOICE_ID") if ENGINE == "elevenlabs" else None}
    for i, s in enumerate(JOB["scenes"]):
        if ENGINE == "elevenlabs":
            for seed in (11, 22):
                j = {"id": f"{i}-el{seed}", "scene": i, "text": s["text"], "seed": seed, "engine": "elevenlabs"}
                j["out"] = str(CACHE / f"el_{digest('el1', os.environ.get('ELEVENLABS_VOICE_ID'), os.environ.get('ELEVENLABS_MODEL', 'eleven_multilingual_v2'), s['text'], seed)}.wav")
                jobs.append(j)
            continue
        if s["text"] == c["voice_text"]:
            jobs.append({"id": f"{i}-approved", "scene": i, "text": s["text"], "out": str(voice)}); continue
        for seed, steps in TAKES:
            j = {"id": f"{i}-{seed}", "scene": i, "text": s["text"], "seed": seed, "steps": steps, "reference": str(voice)}
            j["out"] = str(CACHE / f"tts_{digest('v1', vh, s['text'], seed, steps)}.wav"); jobs.append(j)
    for j in jobs:
        def speak(tmp, j=j):
            if j.get("engine") == "elevenlabs":
                pathlib.Path("/tmp/line.txt").write_text(j["text"], encoding="utf-8")
                return stage(f"voice {j['id']}", 3, PY, "elevenlabs.py", "/tmp/line.txt", str(j["seed"]), str(tmp))
            pathlib.Path("/tmp/one.json").write_text(json.dumps([{**j, "out": str(tmp)}]))
            stage(f"voice {j['id']}", 12, PY, "tts.py", "/tmp/one.json", "0")
        cached(pathlib.Path(j["out"]), speak)
    shutil.rmtree("/tmp/hf", ignore_errors=True)

    # Recognise the trimmed audio, so the word times match the video.
    for j in jobs:
        j["raw"], j["out"] = j["out"], f"/tmp/take_{j['id']}.wav"
        j["frames"] = whole_frames(j["raw"], j["out"])
    pathlib.Path("/tmp/jobs.json").write_text(json.dumps(jobs))
    stage("speech recognition", 12, PY, "asr.py", "/tmp/jobs.json", "medium", "/tmp/asr.json")
    heard = json.loads(pathlib.Path("/tmp/asr.json").read_text()); shutil.rmtree("/tmp/hf", ignore_errors=True)
    pace = sf.info(str(voice)).duration / len(c["voice_text"])
    line, report["voice"] = [], []
    for i, s in enumerate(JOB["scenes"]):
        takes = [j for j in jobs if j["scene"] == i]
        best = min(takes, key=lambda j: (round(heard[j["id"]]["wer"], 2), abs(j["frames"] / FPS / len(j["text"]) - pace)))
        h = heard[best["id"]]
        report["voice"].append({"scene": i, "picked": best["id"], "wer": {j["id"]: round(heard[j["id"]]["wer"], 2) for j in takes}, "heard": h["heard"],
                                "seconds": best["frames"] / FPS})
        line.append({**s, "wav": best["out"], "frames": best["frames"], "words": h["words"]})
    print("VOICE " + json.dumps(report["voice"], ensure_ascii=False), flush=True)
    bad = [v["scene"] for v in report["voice"] if min(v["wer"].values()) > MAX_WER]
    if bad: raise RuntimeError(f"no understandable take for scene {bad}")
    total = sum(s["frames"] for s in line) / FPS
    print(f"LENGTH {total:.2f}s", flush=True)
    if not 20 <= total <= 30: raise RuntimeError(f"{total:.1f}s is outside 20-30 s; change the script before rendering")

    # Website footage, the exact number of frames each scene needs.
    shots = []
    for i, s in enumerate(line):
        if s["kind"] == "site": s["dir"] = f"/tmp/shot_{i}"; shots.append({"anchor": s["anchor"], "frames": s["frames"], "dir": s["dir"]})
    pathlib.Path("/tmp/shots.json").write_text(json.dumps(shots))
    stage("website footage", 10, PY, "footage.py", "shoot", sys.argv[1], "/tmp/shots.json")

    # Creator clips (the slow part), without a label and without an extra encode.
    # Human Performance Engine v1 (HPE_FACE_MIX set): whole-face expression + per-frame emotion from the voice.
    MIX = os.environ.get("HPE_FACE_MIX", "").strip()
    report["hpe"] = {"face_mix": MIX or None, "scenes": {}}
    if MIX:
        stage("speaker baseline", 5, PY, "timeline.py", "baseline", str(voice), "/tmp/baseline.json")
        for i, s in enumerate(line):
            if s["kind"] != "creator": continue
            pathlib.Path(f"/tmp/w_{i}.json").write_text(json.dumps({"words": s["words"], "text": s["text"]}))
            stage(f"timeline {i}", 6, PY, "timeline.py", "build", s["wav"], f"/tmp/w_{i}.json", f"/tmp/tl_{i}.json", "/tmp/baseline.json")
            s["emo"] = f"/tmp/tl_{i}.emo.npy"; shutil.copyfile(f"/tmp/tl_{i}.json", DIR / f"timeline_{i}.json")
        shutil.rmtree("/tmp/hf", ignore_errors=True)
    os.environ["DITTO_RAW"] = "1"; fetched, report["lips"] = False, []
    code = file_hash("ditto.py")
    gains = [g for g in (os.environ.get('DITTO_LIP_GAIN', '1'), os.environ.get('DITTO_POSE_GAIN', '1')) if g != '1'] and \
            [os.environ.get('DITTO_LIP_GAIN', '1'), os.environ.get('DITTO_POSE_GAIN', '1')]   # gain 1 keeps the old cache keys
    for i, s in enumerate(line):
        if s["kind"] != "creator": continue
        hpe = [MIX, file_hash(s["emo"])] if MIX else []
        clip = CACHE / f"clip_{digest('v1', code, fh, file_hash(s['wav']), *gains, *hpe)}.mp4"
        def animate(tmp, i=i, s=s):
            global fetched
            if not fetched: stage("fetch ditto", 10, PY, "fetch.py", "ditto"); fetched = True
            os.environ.pop("DITTO_EMO_SEQ", None); os.environ.pop("DITTO_FACE_MIX", None)
            if MIX: os.environ.update(DITTO_FACE_MIX=MIX, DITTO_EMO_SEQ=s["emo"])
            stage(f"creator clip {i}", 25, PY, "ditto.py", "render", str(face), s["wav"], str(tmp))
            (CACHE / f"{tmp.stem}_sync.json").replace(CACHE / (clip.stem + "_sync.json"))
            for still in CACHE.glob(tmp.stem + "_f*.jpg"): still.unlink()
        s["clip"] = str(cached(clip, animate))
        sync = CACHE / (clip.stem + "_sync.json")
        report["lips"].append({"scene": i, **(json.loads(sync.read_text()) if sync.exists() else {"note": "not measured"})})

    pathlib.Path("/tmp/timeline.json").write_text(json.dumps(line))
    stage("edit", 15, PY, "edit.py", "/tmp/timeline.json", str(MP4))

    # QA on the finished file itself.
    report["file"], report["checks"] = qa()
    text = " ".join(s["text"] for s in line)
    pathlib.Path("/tmp/final.json").write_text(json.dumps([{"id": "final", "text": text, "out": str(MP4)}]))
    stage("recognise finished video", 8, PY, "asr.py", "/tmp/final.json", "medium", "/tmp/final_asr.json")
    fin = json.loads(pathlib.Path("/tmp/final_asr.json").read_text())["final"]
    report["final_speech"] = {"wer": round(fin["wer"], 2), "heard": fin["heard"]}
    report["checks"]["speech_understood"] = fin["wer"] <= MAX_WER
    for old in DIR.glob("*.jpg"): old.unlink()
    t = 0.0
    for i, s in enumerate(line):
        for q in ((.15, .6) if i else (.02, .6)):
            ff("-ss", f"{t + q * s['frames'] / FPS:.2f}", "-i", MP4, "-frames:v", 1, "-vf", "scale=540:-2", "-q:v", 4, DIR / f"s{i}_{int(q * 100):02d}.jpg")
        t += s["frames"] / FPS
    report["sha256"] = file_hash(MP4); ok = all(report["checks"].values())
except Exception as e:
    report["stopped"] = f"{type(e).__name__}: {e}"; print("STOPPED " + report["stopped"], flush=True)
finally:
    report.update(technical_ok=ok, stages=summary, cost_usd=round(sum(s["cost_usd"] for s in summary), 4), wall_s=round(sum(s["wall_s"] for s in summary)),
                  note="technical_ok says nothing about realism; a person must judge that, and publish_ok stays false")
    (DIR / "report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False))
    print("SUMMARY " + json.dumps({k: report.get(k) for k in ("technical_ok", "stopped", "file", "checks", "final_speech", "lips", "cost_usd", "wall_s", "sha256")}, ensure_ascii=False), flush=True)
    for d in ("/tmp/hf", "/tmp/ditto"): shutil.rmtree(d, ignore_errors=True)
    export()
sys.exit(0)   # failures are reported in SUMMARY, never through an exit code that triggers a restart
