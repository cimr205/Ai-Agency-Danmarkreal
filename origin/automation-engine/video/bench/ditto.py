"""Ditto photo animation on CPU, without InsightFace.
usage: ditto.py check                        -> loads the models, times one warp + decode
       ditto.py render portrait wav out.mp4  -> animated 1080x1920 clip + stills + audio/mouth measurement
"""
import io, json, math, os, pathlib, pickle, subprocess, sys, time, types
import numpy as np, cv2
import onnxruntime as ort

if not hasattr(np, "atan2"): np.atan2 = np.arctan2          # Ditto expects numpy 2
M = "/tmp/ditto/"
sys.path.insert(0, "/opt/ditto")
def say(**k): print("DITTO " + json.dumps(k), flush=True)

# --- 1. onnxruntime starts one thread per host core (48), but we only get 8 vCPU.
_Session = ort.InferenceSession
def session(path, *a, **k):
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4 if ("warp" in path or "decoder" in path) else 8   # those two run side by side
    so.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return _Session(path, sess_options=so, providers=["CPUExecutionProvider"])
ort.InferenceSession = session

# --- 2. No InsightFace: inert stand-ins for the import; _crop below never calls them.
for mod, cls in (("insightface_det", "InsightFaceDet"), ("insightface_landmark106", "Landmark106")):
    m = types.ModuleType(f"core.aux_models.{mod}")
    setattr(m, cls, type(cls, (), {"__init__": lambda self, **k: None}))
    sys.modules[m.__name__] = m

# --- 3. Plain numpy blend instead of the Cython extension.
b = types.ModuleType("core.utils.blend")
def blend(mask, warped, frame, out):
    a = mask[..., None]
    out[:] = np.clip(a * warped + (1 - a) * frame, 0, 255).astype(np.uint8)
b.blend_images_cy = blend
sys.modules[b.__name__] = b

# --- 4. The config is a pickle: allow numpy array reconstruction and nothing else.
import core.atomic_components.cfg as cfgmod
class Safe(pickle.Unpickler):
    OK = {("numpy._core.multiarray", "_reconstruct"), ("numpy.core.multiarray", "_reconstruct"), ("numpy", "ndarray"), ("numpy", "dtype")}
    def find_class(self, module, name):
        if (module, name) not in self.OK: raise pickle.UnpicklingError(f"blocked {module}.{name}")
        if name == "_reconstruct":
            import numpy.core.multiarray as ma
            return ma._reconstruct
        return getattr(np, name)
NAMES = {"landmark203_cfg": "landmark203", "appearance_extractor_cfg": "appearance_extractor", "motion_extractor_cfg": "motion_extractor",
         "stitch_network_cfg": "stitch_network", "warp_network_cfg": "warp_network_ori", "decoder_cfg": "decoder", "hubert_cfg": "hubert"}
def load_cfg(path):
    cfg = Safe(io.BytesIO(open(path, "rb").read())).load()
    for k, v in cfg["base_cfg"].items():
        if "device" in v: v["device"] = "cpu"
        if k in NAMES: v["model_path"] = NAMES[k] + ".onnx"
    cfg["base_cfg"]["landmark478_cfg"].update(blaze_face_model_path="blaze_face.onnx", face_mesh_model_path="face_mesh.onnx")
    cfg["audio2motion_cfg"].update(model_path="lmdm_v0.4_hubert.onnx", device="cpu")
    return cfg
cfgmod.load_pkl = load_cfg

# --- 5. Face finding with MediaPipe's BlazeFace + FaceMesh (square windows; BlazeFace expects a large face).
def find_mesh(lm478, img):
    h, w = img.shape[:2]
    for size in (w, int(w * .75), int(w * .5)):
        for y in range(0, max(1, h - size + 1), max(1, size // 4)):
            for x in sorted({(w - size) // 2, 0, w - size}):
                win = np.ascontiguousarray(img[y:y + size, x:x + size])
                mesh = lm478.get(win)
                if mesh is None: continue
                p = mesh.reshape(-1, 3)[:, :2] * size + (x, y)
                # second pass on a tight square around the face: more precise
                c, s = p.mean(0), int(max(np.ptp(p[:, 0]), np.ptp(p[:, 1])) * 1.8)
                s = min(s, w, h); x2 = int(np.clip(c[0] - s / 2, 0, w - s)); y2 = int(np.clip(c[1] - s / 2, 0, h - s))
                m2 = lm478.get(np.ascontiguousarray(img[y2:y2 + s, x2:x2 + s]))
                return p if m2 is None else m2.reshape(-1, 3)[:, :2] * s + (x2, y2)
    return None

JAW = [127, 234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454, 356]
BROW = [70, 63, 105, 66, 107, 336, 296, 334, 293, 300]
def as106(p):
    """The crop only needs the face outline plus eye and mouth centres, so fill those slots of a 106-point layout."""
    out = p[np.resize(JAW + BROW, 106)].copy()
    out[[33, 35, 40, 39]] = p[[33, 133, 159, 145]]
    out[[87, 89, 94, 93]] = p[[362, 263, 386, 374]]
    out[[52, 61]] = p[[61, 291]]
    return out.astype(np.float32)

import core.atomic_components.source2info as s2i
from core.utils.crop import crop_image
def _crop(self, img, last_lmk=None, **kw):
    pts = last_lmk
    if pts is None:
        mesh = find_mesh(self.landmark478, img)
        if mesh is None: raise SystemExit("no face found in portrait")
        pts = as106(mesh)
    c = crop_image(img, pts, dsize=self.landmark203.dsize, scale=1.5, vy_ratio=-0.1, pt_crop_flag=False)
    lmk = self.landmark203(c["img_crop"], c["M_c2o"])
    if last_lmk is None:                    # two independent models must agree on where the mouth is
        face = float(np.ptp(mesh[:, 1]))
        off = float(np.linalg.norm((lmk[48] + lmk[66]) / 2 - (mesh[61] + mesh[291]) / 2) / face)
        say(step="face", face_height_px=round(face), mouth_disagreement=round(off, 3))
        if off > 0.12: raise SystemExit("face landmarks disagree; crop not trustworthy")
    r = crop_image(img, lmk, dsize=512, scale=kw.get("crop_scale", 2.3), vx_ratio=kw.get("crop_vx_ratio", 0),
                   vy_ratio=kw.get("crop_vy_ratio", -0.125), flag_do_rot=kw.get("crop_flag_do_rot", True), pt_crop_flag=False)
    if last_lmk is None:
        say(step="crop", upscale_of_512px_face_render=round(float(np.linalg.norm(r["M_c2o"][:2, 0])), 2))
    return r["img_crop"], r["M_c2o"], lmk
s2i.Source2Info._crop = _crop

# --- 6. Expressiveness. Ditto's lip and head motion is quite small, so it is hard to read at phone distance.
# DITTO_LIP_GAIN scales how far the 6 lip keypoints move away from the portrait's own mouth (1 = Ditto as is);
# DITTO_POSE_GAIN does the same for head rotation in degrees. Both act on the audio-driven motion only,
# so silence stays silence: the gain multiplies a delta that is ~0 when nobody speaks.
import core.atomic_components.motion_stitch as ms
LIP_KP, LIP_GAIN, POSE_GAIN = [6, 12, 14, 17, 19, 20], float(os.environ.get("DITTO_LIP_GAIN", "1")), float(os.environ.get("DITTO_POSE_GAIN", "1"))
_mix = ms._mix_s_d_info
def mix(x_s_info, x_d_info, use_d_keys=("exp", "pitch", "yaw", "roll", "t"), d0=None):
    r = _mix(x_s_info, x_d_info, use_d_keys, d0)
    if LIP_GAIN != 1:
        e, s = r["exp"].reshape(-1, 21, 3).copy(), x_s_info["exp"].reshape(-1, 21, 3)
        e[:, LIP_KP] = s[:, LIP_KP] + (e[:, LIP_KP] - s[:, LIP_KP]) * LIP_GAIN
        r["exp"] = e.reshape(r["exp"].shape).astype(r["exp"].dtype)
    if POSE_GAIN != 1:
        for k in ("pitch", "yaw", "roll"):
            d, s = ms.bin66_to_degree(r[k]), ms.bin66_to_degree(x_s_info[k])
            r[k] = (s + (d - s) * POSE_GAIN).astype(np.float32)
    return r
ms._mix_s_d_info = mix

# --- 7. Whole-face performance. For a photo, Ditto applies its generated expression only to the 6 lip and 5 eye
# keypoints and pins the other 10 (brows, cheeks, face shape) to the photo, which is why only the mouth moves.
# DITTO_FACE_MIX lets that share of the model's own expression through on those 10 keypoints (0 = Ditto as is).
FACE_MIX = float(os.environ.get("DITTO_FACE_MIX", "0"))
_setup = ms.MotionStitch.setup
def setup(self, *a, **k):
    r = _setup(self, *a, **k)
    if FACE_MIX > 0:
        a1 = self.fix_exp_a1.reshape(21, 3).copy(); a2 = self.fix_exp_a2.reshape(21, 3).copy()
        other = [i for i in range(21) if i not in LIP_KP + [11, 13, 15, 16, 18]]
        a1[other] = FACE_MIX; a2[other] = 1 - FACE_MIX
        self.fix_exp_a1, self.fix_exp_a2 = a1.reshape(1, -1), a2.reshape(1, -1)
    return r
ms.MotionStitch.setup = setup
say(step="gains", lip=LIP_GAIN, pose=POSE_GAIN, face_mix=FACE_MIX, emo_seq=os.environ.get("DITTO_EMO_SEQ") or "neutral")

def check():
    import onnx
    m = onnx.load(M + "warp_network_ori.onnx", load_external_data=False)
    say(step="ops", opset={o.domain or "ai.onnx": o.version for o in m.opset_import}, custom=sorted({n.domain for n in m.graph.node if n.domain}))
    warp, dec = session(M + "warp_network_ori.onnx"), session(M + "decoder.onnx")
    f, kp = np.random.rand(1, 32, 16, 64, 64).astype("f4"), np.random.rand(1, 21, 3).astype("f4")
    tw, td = [], []
    for _ in range(3):
        t = time.time(); out = warp.run(None, {"feature_3d": f, "kp_source": kp, "kp_driving": kp})[0]; tw.append(time.time() - t)
        t = time.time(); dec.run(None, {"feature": out}); td.append(time.time() - t)
    say(step="check", warp_s=round(min(tw), 2), decode_s=round(min(td), 2), note="4 threads each, one after the other")

def render(portrait, wav, mp4):
    import torch, librosa
    from stream_pipeline_offline import StreamSDK
    np.random.seed(1024); torch.manual_seed(1024)
    out = pathlib.Path(mp4); base = str(out.with_suffix(""))
    img = cv2.imread(portrait)
    if img is None: raise SystemExit("portrait missing")
    cv2.imwrite("/tmp/src.png", cv2.resize(img, (1080, 1920), interpolation=cv2.INTER_LANCZOS4))
    t = time.time(); sdk = StreamSDK(M + "v0.4_hubert_cfg_trt.pkl", M); say(step="load", s=round(time.time() - t, 1))
    audio, _ = librosa.load(wav, sr=16000)
    n = math.ceil(len(audio) / 16000 * 25)
    t = time.time()
    # DITTO_EMO_SEQ: per-frame emotion (n x 8, Ditto's order) from the AudioPerformanceTimeline; default neutral (4).
    emo = os.environ.get("DITTO_EMO_SEQ")
    emo = np.load(emo).astype(np.float32) if emo else 4
    if not isinstance(emo, int):
        emo = np.concatenate([emo, np.repeat(emo[-1:], max(0, n + 80 - len(emo)), 0)])   # Ditto may look past the end
    sdk.setup("/tmp/src.png", "/tmp/ditto_out.mp4", emo=emo); sdk.setup_Nd(N_d=n)
    sdk.audio2motion_queue.put(sdk.wav2feat.wav2feat(audio, sr=16000)); sdk.close()
    took = time.time() - t
    say(step="render", frames=n, s=round(took, 1), s_per_frame=round(took / n, 2))
    # DITTO_RAW=1: no label and no second encode, because the final edit adds the label to every frame.
    # -shortest could drop frames from a copied stream, and here picture and sound already have the same length.
    raw = os.environ.get("DITTO_RAW") == "1"
    picture = ["-c:v", "copy"] if raw else ["-vf",
        "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='AI-genereret':fontsize=34:fontcolor=white:"
        "box=1:boxcolor=black@0.45:boxborderw=14:x=40:y=150", "-r", "25", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p"]
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", sdk.tmp_output_path, "-i", wav, *picture,
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", *([] if raw else ["-shortest"]), mp4], check=True)

    sync(mp4)

def sync(mp4):
    """Proxy for lip-sync (not a substitute for watching it): mouth opening per frame vs. loudness, by time offset.
    Works from the finished MP4 alone; also writes stills and a JSON file, so a lost log line loses nothing."""
    import librosa
    from core.aux_models.mediapipe_landmark478 import Landmark478
    base = str(pathlib.Path(mp4).with_suffix(""))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", mp4, "-ac", "1", "-ar", "16000", "/tmp/sync.wav"], check=True)
    audio, _ = librosa.load("/tmp/sync.wav", sr=16000)
    n = math.ceil(len(audio) / 16000 * 25)
    lm, cap, mouth, i, box = Landmark478(M + "blaze_face.onnx", M + "face_mesh.onnx", "cpu"), cv2.VideoCapture(mp4), [], 0, None
    stills = {int(n * q) for q in (.1, .3, .5, .7, .9)}
    while True:
        ok, fr = cap.read()
        if not ok: break
        if i in stills: cv2.imwrite(f"{base}_f{i:04d}.jpg", fr, [cv2.IMWRITE_JPEG_QUALITY, 93])
        rgb = cv2.cvtColor(fr, cv2.COLOR_BGR2RGB)
        if box is None:
            p = find_mesh(lm, rgb)
            if p is None: raise SystemExit("no face in rendered video")
            s = int(max(np.ptp(p[:, 0]), np.ptp(p[:, 1])) * 2); s = min(s, 1080)
            c = p.mean(0); box = (int(np.clip(c[0] - s / 2, 0, 1080 - s)), int(np.clip(c[1] - s / 2, 0, 1920 - s)), s)
        x, y, s = box
        m = lm.get(np.ascontiguousarray(rgb[y:y + s, x:x + s]))
        if m is None: mouth.append(np.nan)
        else:
            m = m.reshape(-1, 3)[:, :2]
            mouth.append(np.linalg.norm(m[13] - m[14]) / np.linalg.norm(m[10] - m[152]))
        i += 1
    mouth = np.array(mouth); k = min(len(mouth), n); miss = int(np.isnan(mouth).sum())
    mouth = np.nan_to_num(mouth[:k], nan=np.nanmean(mouth))
    env = np.array([np.sqrt(np.mean(audio[j * 640:(j + 1) * 640] ** 2) + 1e-12) for j in range(k)])
    env = np.convolve(env, np.ones(3) / 3, "same")
    cor = {}
    for lag in range(-6, 7):                # positive lag = mouth later than sound
        a, c2 = (env[:k - lag], mouth[lag:k]) if lag >= 0 else (env[-lag:k], mouth[:k + lag])
        cor[lag] = float(np.corrcoef(a, c2)[0, 1]) if len(a) > 5 and a.std() > 0 and c2.std() > 0 else 0.0
    best = max(cor, key=cor.get)
    res = dict(best_offset_ms=best * 40, corr_best=round(cor[best], 2), corr_at_0=round(cor[0], 2),
        mouth_open_range=[round(float(np.percentile(mouth, q)), 3) for q in (5, 95)], frames_without_face=miss)
    pathlib.Path(base + "_sync.json").write_text(json.dumps(res)); say(step="sync_proxy", **res)

if __name__ == "__main__":
    {"check": check, "render": render, "sync": sync}[sys.argv[1]](*sys.argv[2:])
