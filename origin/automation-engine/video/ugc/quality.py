"""Automated quality gate for a talking-head clip.  usage: quality.py clip.mp4 timeline.json [more pairs...]
Measures, from the finished MP4 and its AudioPerformanceTimeline:
  sync      SyncNet offset/LSE-C/LSE-D (syncnet.py)
  closure   share of p/b/m phonemes where the lips actually (nearly) close
  silence   mouth movement in pauses relative to speech (should be low)
  face      brow, head and mouth-shape movement (expressiveness) and high-frequency landmark jitter
  identity  stability of the face shape (normalised landmark geometry) over time
Status: FAILED on a hard failure, otherwise NEEDS_REVIEW. Never PASSED: human realism is not measured here, and the
thresholds below are provisional until validated on real human reference videos."""
import json, sys
import numpy as np, cv2

sys.path.insert(0, "/app")
LIMITS = {"max_offset_frames": 1, "min_lse_c": 5.5, "min_closure_rate": 0.6, "max_silence_ratio": 0.5, "max_jitter": 0.004, "max_identity_drift": 0.03}

def landmarks(mp4):
    import ditto
    from core.aux_models.mediapipe_landmark478 import Landmark478
    lm = Landmark478(ditto.M + "blaze_face.onnx", ditto.M + "face_mesh.onnx", "cpu")
    cap, out, box = cv2.VideoCapture(mp4), [], None
    while True:
        ok, fr = cap.read()
        if not ok: break
        rgb = cv2.cvtColor(fr, cv2.COLOR_BGR2RGB); H, W = rgb.shape[:2]
        if box is None:
            p = ditto.find_mesh(lm, rgb)
            if p is None: return None
            s = min(int(max(np.ptp(p[:, 0]), np.ptp(p[:, 1])) * 2), W, H); c = p.mean(0)
            box = (int(np.clip(c[0] - s / 2, 0, W - s)), int(np.clip(c[1] - s / 2, 0, H - s)), s)
        x, y, s = box
        m = lm.get(np.ascontiguousarray(rgb[y:y + s, x:x + s]))
        out.append(None if m is None else m.reshape(-1, 3)[:, :2] * s + (x, y))
    return out

def measure(mp4, tl):
    L = landmarks(mp4)
    if L is None: return {"status": "FAILED", "why": ["no face"]}
    n = min(len(L), tl["frames_n"]); miss = sum(l is None for l in L[:n])
    good = [l for l in L[:n] if l is not None]; ref = good[0]
    fill = [l if l is not None else ref for l in L[:n]]
    P = np.stack(fill)                                                  # n x 478 x 2
    fh = np.linalg.norm(P[:, 10] - P[:, 152], axis=1).mean()          # face height
    gap = np.linalg.norm(P[:, 13] - P[:, 14], axis=1) / fh             # inner lip gap
    width = np.linalg.norm(P[:, 61] - P[:, 291], axis=1) / fh          # mouth width (spread/round)
    brow = (np.linalg.norm(P[:, 105] - P[:, 159], axis=1) + np.linalg.norm(P[:, 334] - P[:, 386], axis=1)) / 2 / fh
    eye_l = np.linalg.norm(P[:, 159] - P[:, 145], axis=1) / fh
    roll = np.degrees(np.arctan2(P[:, 263, 1] - P[:, 33, 1], P[:, 263, 0] - P[:, 33, 0]))
    nose = P[:, 1] / fh
    voiced = np.array([f["voiced"] for f in tl["frames"][:n]])
    speech_gap = np.median(gap[voiced]) if voiced.any() else np.median(gap)
    # Lip closure at p/b/m: minimum gap within the phone (+-1 frame) below 35 % of the typical speech opening.
    hits, total = 0, 0
    for b in tl["events"]["bilabials"]:
        a, e = max(0, int(b["start"] * 25) - 1), min(n, int(b["end"] * 25) + 2)
        if e <= a: continue
        total += 1; hits += gap[a:e].min() <= 0.35 * speech_gap
    closure = hits / total if total else None
    # Movement in pauses (>= 200 ms, inner frames only) relative to movement in speech.
    sil = np.zeros(n, bool)
    for p in tl["events"]["pauses"]:
        a, e = int(p["start"] * 25) + 2, int(p["end"] * 25) - 2
        if e > a: sil[a:e] = True
    dg = np.abs(np.diff(gap, prepend=gap[0]))
    silence_ratio = float(dg[sil].mean() / (dg[voiced].mean() + 1e-9)) if sil.any() and voiced.any() else None
    # Jitter: frame-to-frame acceleration of rigid points (eye corners, nose bridge), relative to face height.
    rigid = P[:, [33, 263, 168, 6]] / fh
    jitter = float(np.abs(np.diff(rigid, n=2, axis=0)).mean()) if n > 3 else 0.0
    # Identity: Procrustes-free proxy - normalised distances between stable landmarks vs. the first frame.
    idx = [33, 133, 362, 263, 1, 168, 61, 291, 152, 10, 234, 454]
    D = np.stack([np.linalg.norm(P[:, i] - P[:, j], axis=1) for k, i in enumerate(idx) for j in idx[k + 1:]], 1) / fh
    drift = float(np.percentile(np.abs(D - D[0]).mean(1), 95))
    face = {"mouth_open_std": round(float(gap.std()), 4), "mouth_width_std": round(float(width.std()), 4), "brow_std": round(float(brow.std()), 4),
            "eye_open_std": round(float(eye_l.std()), 4), "head_roll_std_deg": round(float(roll.std()), 3),
            "head_shift_std": round(float(np.linalg.norm(nose - nose.mean(0), axis=1).std()), 4)}
    import syncnet
    if "_sn" not in globals(): globals()["_sn"] = syncnet.load()[0]
    sn = syncnet.score(_sn, mp4)
    why, review = [], []
    if miss > 0.05 * n: why.append(f"face missing in {miss} frames")
    if abs(sn["offset_frames"]) > LIMITS["max_offset_frames"] + 1: why.append(f"av offset {sn['offset_frames']} frames")
    elif abs(sn["offset_frames"]) > LIMITS["max_offset_frames"]: review.append("av offset 2 frames")
    if sn["lse_c"] < LIMITS["min_lse_c"]: review.append(f"low sync confidence {sn['lse_c']}")
    if closure is not None and closure < LIMITS["min_closure_rate"]: review.append(f"lips close on {closure:.0%} of p/b/m")
    if silence_ratio is not None and silence_ratio > LIMITS["max_silence_ratio"]: review.append(f"mouth moves in pauses ({silence_ratio:.2f})")
    if jitter > LIMITS["max_jitter"]: review.append(f"jitter {jitter:.4f}")
    if drift > LIMITS["max_identity_drift"]: why.append(f"face shape drift {drift:.3f}")
    return {"status": "FAILED" if why else "NEEDS_REVIEW", "why": why + review, "frames": n, "frames_without_face": miss,
            "sync": sn, "closure_rate": None if closure is None else round(closure, 2), "bilabials": total,
            "silence_motion_ratio": None if silence_ratio is None else round(silence_ratio, 2), "jitter": round(jitter, 5),
            "identity_drift_p95": round(drift, 4), "face": face, "limits": LIMITS,
            "human_review": "required: mouth naturalness, expressiveness, voice match, body language, UGC authenticity"}

if __name__ == "__main__":
    a = sys.argv[1:]
    for mp4, tlp in zip(a[::2], a[1::2]):
        try: r = measure(mp4, json.load(open(tlp)))
        except Exception as e: r = {"status": "FAILED", "why": [f"quality gate could not run: {type(e).__name__}: {e}"]}
        print("QUALITY " + json.dumps({"clip": mp4.rsplit("/", 1)[-1], **r}), flush=True)
