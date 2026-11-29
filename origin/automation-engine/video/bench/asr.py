"""Intelligibility check: does an independent Danish ASR hear the script? usage: asr.py jobs.json [model] [out.json]"""
import json, re, sys, time
from faster_whisper import WhisperModel

def norm(s): return re.sub(r"[^\wæøå ]+", "", s.lower()).split()
def wer(ref, hyp):
    d = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        prev, d[0] = d[0], i
        for k, h in enumerate(hyp, 1):
            prev, d[k] = d[k], min(d[k] + 1, d[k - 1] + 1, prev + (r != h))
    return d[-1] / max(1, len(ref))

m = WhisperModel(sys.argv[2] if len(sys.argv) > 2 else "small", device="cpu", compute_type="int8", cpu_threads=8)
scores = {}
for j in json.load(open(sys.argv[1])):
    t = time.time()
    segs, _ = m.transcribe(j["out"], language="da", beam_size=5)
    text = " ".join(s.text.strip() for s in segs)
    scores[j["id"]] = wer(norm(j["text"]), norm(text))
    print("ASR " + json.dumps({"id": j["id"], "script": j["text"], "heard": text, "word_error_rate": round(wer(norm(j["text"]), norm(text)), 2),
                               "s": round(time.time() - t, 1)}, ensure_ascii=False), flush=True)
if len(sys.argv) > 3: json.dump(scores, open(sys.argv[3], "w"))
