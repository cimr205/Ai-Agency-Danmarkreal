"""AudioPerformanceTimeline: one shared, frame-accurate description of a voice track (25 fps, 40 ms per frame).
usage: timeline.py build <wav> <words.json|-> <out.json> [baseline.json]   -> timeline JSON (+ <out>.emo.npy)
       timeline.py baseline <wav> <out.json>                                -> speaker baseline statistics

Signals per frame: voiced (VAD), energy_db, f0_hz (pYIN), phoneme + viseme (phoneme CTC recogniser, i.e. what was
actually pronounced, not a spelling rule), speaking rate, emphasis, arousal (an estimate with a confidence, never a fact).
Events: words (from the speech recogniser, with the script check), pauses, bilabial closures (p b m).
The audio itself is never modified; everything here only reads it.

Phonemes: facebook/wav2vec2-xlsr-53-espeak-cv-ft (Apache-2.0, multilingual IPA). Its tokenizer is not loaded (it would
need espeak/phonemizer, GPL); the vocabulary is read from vocab.json and the CTC output is decoded here."""
import json, math, sys
import numpy as np

FPS = 25
PHONE_MODEL, PHONE_REV = "facebook/wav2vec2-xlsr-53-espeak-cv-ft", "2c733782da5604684829819a5eb744c193fe9398"
VISEME = {  # IPA symbol -> mouth class. Unknown symbols fall back to "other" (never to "open").
    "closed": "p b m", "labiodental": "f v ʋ", "rounded": "o ɔ u y ø œ ʊ ʏ ɒ w ɵ ɞ",
    "open": "a ɑ æ ɐ ʌ ɶ", "mid": "ɛ e ə ɜ", "spread": "i ɪ ɨ",
    "tongue": "t d n l s z θ ð ɾ r ɹ ʃ ʒ ɕ ʂ ts dz tʃ dʒ", "back": "k g ɡ ŋ h ʁ ʀ x χ j ɣ ç",
}
PH2VIS = {p: v for v, ps in VISEME.items() for p in ps.split()}
VOWELS = set("a ɑ æ ɐ ʌ ɶ ɛ e ə ɜ i ɪ ɨ o ɔ u y ø œ ʊ ʏ ɒ ɵ ɞ".split())
EMO = ["Angry", "Disgust", "Fear", "Happy", "Neutral", "Sad", "Surprise", "Contempt"]   # Ditto's order

def viseme_of(phone):
    base = phone.strip("ːˑ̃ʰʲʷ̩̯ˈˌ")
    return PH2VIS.get(base) or PH2VIS.get(base[:1]) or "other"

def load(path):
    import soundfile as sf
    w, sr = sf.read(path, dtype="float32")
    return (w.mean(1) if w.ndim > 1 else w), sr

def resample(w, sr, to):
    if sr == to: return w
    import librosa
    return librosa.resample(w, orig_sr=sr, target_sr=to)

def frame_energy_db(w, sr, n):
    hop = sr // FPS     # a last frame with no samples left counts as silence (an empty mean would be NaN and poison the VAD)
    return np.array([10 * np.log10(np.mean(w[i * hop:(i + 1) * hop] ** 2) + 1e-10) if len(w[i * hop:(i + 1) * hop]) else -100.0 for i in range(n)])

def vad(db, min_gap=3, min_run=2):
    """Speech where energy is within 35 dB of the loudest frame and 6 dB above the noise floor; gaps < 120 ms are bridged."""
    db = np.nan_to_num(np.asarray(db, float), nan=-100.0)
    thr = max(db.max() - 35, np.percentile(db, 10) + 6)
    v = db > thr
    out = v.copy()
    i = 0
    while i < len(v):                       # bridge short gaps
        if not out[i]:
            j = i
            while j < len(v) and not out[j]: j += 1
            if 0 < i and j < len(v) and j - i < min_gap: out[i:j] = True
            i = j
        else: i += 1
    i = 0
    while i < len(out):                     # drop blips
        if out[i]:
            j = i
            while j < len(out) and out[j]: j += 1
            if j - i < min_run: out[i:j] = False
            i = j
        else: i += 1
    return out

def runs(mask, value):
    """[(start_frame, end_frame_exclusive)] where mask == value."""
    out, i = [], 0
    while i < len(mask):
        if mask[i] == value:
            j = i
            while j < len(mask) and mask[j] == value: j += 1
            out.append((i, j)); i = j
        else: i += 1
    return out

def pitch(w, sr, n):
    import librosa
    w16 = resample(w, sr, 16000)
    f0, voiced, prob = librosa.pyin(w16, fmin=70, fmax=500, sr=16000, frame_length=1024, hop_length=640, center=True)
    f0 = np.pad(f0, (0, max(0, n - len(f0))), constant_values=np.nan)[:n]
    return np.where(np.isfinite(f0), f0, np.nan)

_PH = {}
def phoneme_segments(w, sr):
    """[(phone, start_s, end_s, confidence)] from the CTC recogniser (20 ms steps)."""
    import torch
    from huggingface_hub import hf_hub_download
    from transformers import Wav2Vec2ForCTC, Wav2Vec2FeatureExtractor
    if not _PH:
        _PH["fe"] = Wav2Vec2FeatureExtractor.from_pretrained(PHONE_MODEL, revision=PHONE_REV)
        _PH["m"] = Wav2Vec2ForCTC.from_pretrained(PHONE_MODEL, revision=PHONE_REV).eval()
        vocab = json.load(open(hf_hub_download(PHONE_MODEL, "vocab.json", revision=PHONE_REV)))
        _PH["id2"] = {i: t for t, i in vocab.items()}
    w16 = resample(w, sr, 16000)
    x = _PH["fe"](w16, sampling_rate=16000, return_tensors="pt").input_values
    with torch.no_grad(): p = torch.softmax(_PH["m"](x).logits[0], -1).numpy()
    step = len(w16) / 16000 / len(p)
    ids, conf = p.argmax(1), p.max(1)
    blank = _PH["m"].config.pad_token_id
    segs, i = [], 0
    while i < len(ids):
        j = i
        while j < len(ids) and ids[j] == ids[i]: j += 1
        tok = _PH["id2"].get(int(ids[i]), "")
        if ids[i] != blank and tok not in ("<s>", "</s>", "<unk>", "|", " ", ""):
            segs.append((tok, round(i * step, 3), round(j * step, 3), round(float(conf[i:j].mean()), 3)))
        i = j
    # CTC emits short spikes; a phone lasts until the next one starts (or at most 200 ms).
    out = []
    for k, (t, a, b, c) in enumerate(segs):
        nxt = segs[k + 1][1] if k + 1 < len(segs) else b + 0.2
        out.append((t, a, round(min(nxt, a + 0.2), 3), c))
    return out

def emotion_sequence(arousal, emphasis):
    """Per-frame Ditto emotion (n x 8): Neutral <-> Happy by arousal, a touch of Surprise on emphasised words. Rows sum to 1."""
    arousal, emphasis = np.asarray(arousal, float), np.asarray(emphasis, float)
    emo = np.zeros((len(arousal), 8), np.float32)
    hap = np.clip((arousal - 0.45) / 0.4, 0, 1) * 0.75
    sur = np.clip(emphasis, 0, 1) * 0.15 * (arousal > 0.5)
    emo[:, EMO.index("Happy")], emo[:, EMO.index("Surprise")] = hap, sur
    emo[:, EMO.index("Neutral")] = 1 - hap - sur
    return emo

def zs(x, ref_mean, ref_std):
    return (x - ref_mean) / (ref_std + 1e-6)

def stats(w, sr):
    n = int(math.ceil(len(w) / sr * FPS))
    db, f0 = frame_energy_db(w, sr, n), pitch(w, sr, n)
    v = vad(db); fv = f0[v & np.isfinite(f0)]
    semis = 12 * np.log2(fv / np.median(fv)) if len(fv) else np.array([0.0])
    return {"f0_median": float(np.median(fv)) if len(fv) else None, "f0_range_st": float(np.percentile(semis, 90) - np.percentile(semis, 10)),
            "energy_db": float(np.median(db[v])) if v.any() else None, "voiced_s": float(v.sum() / FPS)}

def word_check(words, script):
    """Script words vs recognised words. Returns (mismatch, ratio). A mismatch is reported, never forced into alignment."""
    if not script or not words: return False, 1.0
    norm = lambda s: "".join(ch for ch in s.lower() if ch.isalnum() or ch in "æøå")
    a, b = [norm(x) for x in script.split()], [norm(w[0]) for w in words]
    import difflib
    r = difflib.SequenceMatcher(a=a, b=b).ratio()
    return r < 0.75, round(r, 3)

def build(wav, words=None, script=None, baseline=None):
    w, sr = load(wav)
    n = int(math.ceil(len(w) / sr * FPS))
    db, f0 = frame_energy_db(w, sr, n), pitch(w, sr, n)
    voiced = vad(db)
    phones = phoneme_segments(w, sr)
    t = (np.arange(n) + 0.5) / FPS
    ph = ["sil"] * n; vis = ["sil"] * n; pconf = np.zeros(n)
    for p, a, b, c in phones:
        for k in range(int(a * FPS), min(n, int(math.ceil(b * FPS)))):
            if a <= t[k] < b or ph[k] == "sil": ph[k], vis[k], pconf[k] = p, viseme_of(p), c
    for k in range(n):
        if not voiced[k] and vis[k] != "closed": ph[k], vis[k] = "sil", "sil"
    # Speaking rate: vowels per voiced second in a 1.6 s window.
    vow = np.zeros(n)
    for p, a, b, c in phones:
        if p.strip("ːˑ̃ʰʲʷ̩̯ˈˌ")[:1] in VOWELS: vow[min(n - 1, int(a * FPS))] += 1
    win = int(1.6 * FPS)
    rate = np.convolve(vow, np.ones(win), "same") / np.maximum(np.convolve(voiced.astype(float), np.ones(win), "same") / FPS, 0.4)
    # Arousal relative to the speaker's own baseline (pitch level, pitch movement, energy, rate). An estimate.
    b = baseline or stats(w, sr)
    semis = np.where(np.isfinite(f0), 12 * np.log2(np.where(np.isfinite(f0), f0, 1) / (b["f0_median"] or 150)), np.nan)
    def roll(x, k):
        out = np.full(len(x), np.nan)
        for i in range(len(x)):
            seg = x[max(0, i - k):i + k + 1]; seg = seg[np.isfinite(seg)]
            if len(seg) >= 3: out[i] = seg.mean() if k else seg[0]
        return out
    lvl = roll(semis, 12)
    mov = np.array([np.nanstd(semis[max(0, i - 12):i + 13]) if np.isfinite(semis[max(0, i - 12):i + 13]).sum() >= 3 else np.nan for i in range(n)])
    en = roll(np.where(voiced, db, np.nan), 12)
    z = 0.9 * np.nan_to_num(zs(lvl, 0, 2.5)) + 0.6 * np.nan_to_num(zs(mov, b["f0_range_st"] / 3.3, 1.2)) \
        + 0.4 * np.nan_to_num(zs(en, b["energy_db"] or -25, 4)) + 0.3 * zs(rate, 4.5, 1.5)
    ar = 1 / (1 + np.exp(-(z - 0.4)))
    k = np.exp(-0.5 * (np.arange(-25, 26) / 10) ** 2); k /= k.sum()
    ar = np.convolve(np.pad(ar, 25, mode="edge"), k, "valid")
    conf = np.clip(np.convolve(voiced.astype(float), np.ones(25) / 25, "same") * 1.2, 0, 1)
    ar = 0.35 + (ar - 0.35) * conf           # low confidence (pauses) -> towards a calm default
    # Emphasis per word: louder and higher than the clip's own average.
    ev_words, emph = [], np.zeros(n)
    if words:
        ws = []
        for wd, a, bb in words:
            fr = slice(int(a * FPS), max(int(a * FPS) + 1, int(bb * FPS)))
            ws.append((wd, a, bb, np.nanmean(db[fr]), np.nanmean(semis[fr]) if np.isfinite(semis[fr]).any() else np.nan))
        e_all = np.array([x[3] for x in ws]); p_all = np.array([x[4] for x in ws])
        for wd, a, bb, e, p in ws:
            s = 0.6 * zs(e, np.nanmean(e_all), np.nanstd(e_all)) + 0.4 * (zs(p, np.nanmean(p_all), np.nanstd(p_all)) if np.isfinite(p) else 0)
            ev_words.append({"word": wd, "start": round(a, 3), "end": round(bb, 3), "emphasis": round(float(s), 2)})
            if s > 1.0: emph[int(a * FPS):int(bb * FPS) + 1] = min(1.0, s - 0.5)
    mismatch, ratio = word_check(words, script)
    pauses = [{"start": a / FPS, "end": e / FPS} for a, e in runs(voiced, False) if e - a >= 5 and a > 0 and e < n]
    bil = [{"phone": p, "start": a, "end": bb} for p, a, bb, c in phones if viseme_of(p) == "closed"]
    # Ditto emotion per frame: Neutral <-> Happy by arousal, a touch of Surprise on emphasis. Sums to 1.
    emo = emotion_sequence(ar, emph)
    frames = [{"i": i, "t": round(i / FPS, 3), "voiced": bool(voiced[i]), "energy_db": round(float(db[i]), 1),
               "f0_hz": None if not np.isfinite(f0[i]) else round(float(f0[i]), 1), "phoneme": ph[i], "viseme": vis[i],
               "phoneme_conf": round(float(pconf[i]), 2), "rate_vps": round(float(rate[i]), 2), "emphasis": round(float(emph[i]), 2),
               "arousal": round(float(ar[i]), 3), "arousal_conf": round(float(conf[i]), 2)} for i in range(n)]
    return {"fps": FPS, "frames_n": n, "duration_s": round(len(w) / sr, 3), "baseline": b,
            "summary": {"voiced_s": round(float(voiced.sum() / FPS), 2), "arousal_mean": round(float(ar[voiced].mean() if voiced.any() else ar.mean()), 3),
                        "rate_vps": round(float(np.median(rate[voiced])) if voiced.any() else 0.0, 2), "phones": len(phones),
                        "bilabials": len(bil), "pauses": len(pauses), "script_mismatch": mismatch, "script_match_ratio": ratio},
            "events": {"words": ev_words, "pauses": pauses, "bilabials": bil, "phonemes": [list(p) for p in phones]},
            "frames": frames}, emo

if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "baseline":
        w, sr = load(sys.argv[2]); json.dump(stats(w, sr), open(sys.argv[3], "w"), indent=1)
    elif cmd == "build":
        wav, wj, out = sys.argv[2:5]
        base = json.load(open(sys.argv[5])) if len(sys.argv) > 5 else None
        wd = json.load(open(wj)) if wj != "-" else {}
        tl, emo = build(wav, wd.get("words"), wd.get("text"), base)
        json.dump(tl, open(out, "w"), ensure_ascii=False)
        np.save(out[:-5] + ".emo.npy", emo)
        print("TIMELINE " + json.dumps({"out": out, **tl["summary"]}, ensure_ascii=False), flush=True)
