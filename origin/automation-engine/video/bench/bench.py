"""Orchestrates the benchmark: each stage is its own process with a hard timeout, so RAM is returned between
stages and measured per stage. Prints RESULT/SUMMARY lines; artifacts go to OUT_DIR (a small volume)."""
import json, os, pathlib, resource, shutil, subprocess, sys, threading, time

OUT = pathlib.Path(os.environ.get("OUT_DIR", "/out")); OUT.mkdir(parents=True, exist_ok=True)
VOICE = "A Danish woman in her early thirties, warm, natural and relaxed, talking casually to a friend"

# Run once per deployment, whatever the platform's restart policy does.
marker = OUT / f"ran_{os.environ.get('RAILWAY_DEPLOYMENT_ID', 'local')}"
try: marker.touch(exist_ok=False)
except FileExistsError:
    print("BENCH already ran for this deployment; exiting without doing any work", flush=True); sys.exit(0)
if os.environ.get("EXPORT_ONLY") == "1":
    # Print the existing (synthetic, non-sensitive) artifacts to this service's own log; no models are run.
    import base64, hashlib
    for f in sorted([*OUT.glob("face_*.mp4"), *OUT.glob("face_5s_f*.jpg")]):
        raw = f.read_bytes(); b = base64.b64encode(raw).decode(); parts = [b[i:i + 6000] for i in range(0, len(b), 6000)]
        for i, c in enumerate(parts):
            print(f"B64 {f.name} {i} {len(parts)} {hashlib.sha256(raw).hexdigest()} {c}", flush=True); time.sleep(0.02)
    print("EXPORT done", flush=True); sys.exit(0)
for old in OUT.glob("*"):                      # never report a previous run's files as this run's result
    if old != marker and old.is_file() and not old.name.startswith("ran_"): old.unlink()

JOBS = [
    {"id": "3s", "text": "Hvor mange kunder glemte I at følge op på?"},
    {"id": "5s", "text": "En ny kunde skriver til jer. Men hvem følger egentlig op, og hvornår sker det?"},
]
for j in JOBS:
    j.update(voice=VOICE, out=str(OUT / f"voice_{j['id']}.wav"), mp4=str(OUT / f"face_{j['id']}.mp4"))
JOBS[1]["reference"] = JOBS[0]["out"]          # same speaker in clip 2 = the voice-consistency test
pathlib.Path("/tmp/jobs.json").write_text(json.dumps(JOBS))

# Railway list prices (USD): $20 per vCPU-month, $10 per GB-month.
CPU_S, GB_S = 20 / (30 * 86400), 10 / (30 * 86400)

def rss_gb(pid):
    try:
        for line in open(f"/proc/{pid}/status"):
            if line.startswith("RssAnon"): return int(line.split()[1]) / 1048576
    except OSError: pass
    return 0.0

summary, failed = [], False
def stage(name, timeout, *args):
    t, before = time.time(), resource.getrusage(resource.RUSAGE_CHILDREN)
    p = subprocess.Popen([sys.executable, f"{name}.py", "/tmp/jobs.json", *args])
    samples, stop = [], threading.Event()
    def watch():
        while not stop.wait(0.5): samples.append(rss_gb(p.pid))
    th = threading.Thread(target=watch, daemon=True); th.start()
    try: rc = p.wait(timeout=timeout)
    except subprocess.TimeoutExpired: p.kill(); p.wait(); rc = "timeout"
    stop.set(); th.join()
    after, wall = resource.getrusage(resource.RUSAGE_CHILDREN), time.time() - t
    cpu = (after.ru_utime + after.ru_stime) - (before.ru_utime + before.ru_stime)
    peak, avg = max(samples or [0]), sum(samples) / max(1, len(samples))
    r = {"stage": " ".join([name, *args]), "exit": rc, "wall_s": round(wall, 1), "cpu_s": round(cpu, 1), "avg_vcpu": round(cpu / wall, 1),
         "peak_anon_gb": round(peak, 2), "cost_usd": round(cpu * CPU_S + avg * wall * GB_S, 5)}
    if rc == -9: r["hint"] = "killed (SIGKILL): most likely out of memory"
    print("RESULT " + json.dumps(r), flush=True); summary.append(r)
    return rc == 0

try:
    print("BENCH start; cpu.max=" + (open("/sys/fs/cgroup/cpu.max").read().strip() if os.path.exists("/sys/fs/cgroup/cpu.max") else "n/a"), flush=True)
    if all(stage("tts", 15 * 60, str(i)) for i in range(len(JOBS))):   # one process per clip: RAM is returned
        asr_ok = stage("asr", 8 * 60)
        failed = not stage("face", 10 * 60) or not asr_ok
    else: failed = True
finally:
    (OUT / "summary.json").write_text(json.dumps(summary, indent=1))
    shutil.rmtree("/tmp/hf", ignore_errors=True)
    print("SUMMARY " + json.dumps({"ok": not failed, "total_cost_usd": round(sum(s["cost_usd"] for s in summary), 4),
          "files": sorted(f"{f.name}:{f.stat().st_size}" for f in OUT.iterdir() if f.is_file())}), flush=True)
sys.exit(0)   # a failed benchmark is reported in SUMMARY, never through an exit code that triggers a restart
