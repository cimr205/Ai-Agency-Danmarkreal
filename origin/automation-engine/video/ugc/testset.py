"""The fixed lip-sync test set: lines, tempo variants and the trimming used for every test. Shared by lipsync_test.py and hpe_test.py."""
import hashlib, subprocess
import numpy as np, soundfile as sf

FPS, SR = 25, 48000
LINES = {
    "da_calm": "Jeg bruger ti minutter hver morgen på at gå mine kunder igennem. Det giver ro.",
    "da_excited": "I går lukkede vi tre nye kunder! Helt vildt, og det startede med én opfølgning!",
    "da_pauses": "Altså... jeg troede først, det var for svært. Men så prøvede jeg. Og det virkede.",
    "da_mbp": "Mange små bureauer bruger penge på møder, men glemmer at ringe tilbage bagefter.",
    "en": "Honestly, most small teams don't lose deals on price. They lose them because nobody followed up.",
}
TEMPO = {"da_fast": ("da_mbp", 1.3), "da_slow": ("da_mbp", 0.8)}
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
