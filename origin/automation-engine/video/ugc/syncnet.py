"""SyncNet lip-sync score for a talking-head MP4 (evaluation only, never part of a video).
usage: syncnet.py clip.mp4 [more.mp4 ...]  -> one "SYNCNET {...}" line per clip
Model definition copied from joonson/syncnet_python @907c0b5 (MIT); weights syncnet_v2.model from the VGG site,
loaded with weights_only=True. Face crop follows that repo's run_pipeline.crop_video (crop_scale 0.4, 224 px),
with MediaPipe face-mesh boxes instead of S3FD. Scores as in Wav2Lip/LatentSync papers:
  offset_frames (0 is ideal; positive = picture late), LSE-C confidence (higher is better), LSE-D min distance (lower is better)."""
import hashlib, json, math, os, pathlib, subprocess, sys, urllib.request
import numpy as np, cv2, torch, torch.nn as nn
from scipy import signal
from scipy.io import wavfile
import python_speech_features

sys.path.insert(0, "/app")   # reuse ditto.py's face finder
WEIGHTS, URL = "/tmp/syncnet_v2.model", "https://www.robots.ox.ac.uk/~vgg/software/lipsync/data/syncnet_v2.model"

class S(nn.Module):
    def __init__(self, n=1024):
        super().__init__()
        R = lambda: nn.ReLU(inplace=True)
        self.netcnnaud = nn.Sequential(
            nn.Conv2d(1, 64, (3, 3), (1, 1), (1, 1)), nn.BatchNorm2d(64), R(), nn.MaxPool2d((1, 1), (1, 1)),
            nn.Conv2d(64, 192, (3, 3), (1, 1), (1, 1)), nn.BatchNorm2d(192), R(), nn.MaxPool2d((3, 3), (1, 2)),
            nn.Conv2d(192, 384, (3, 3), padding=(1, 1)), nn.BatchNorm2d(384), R(),
            nn.Conv2d(384, 256, (3, 3), padding=(1, 1)), nn.BatchNorm2d(256), R(),
            nn.Conv2d(256, 256, (3, 3), padding=(1, 1)), nn.BatchNorm2d(256), R(), nn.MaxPool2d((3, 3), (2, 2)),
            nn.Conv2d(256, 512, (5, 4), padding=(0, 0)), nn.BatchNorm2d(512), nn.ReLU())
        self.netfcaud = nn.Sequential(nn.Linear(512, 512), nn.BatchNorm1d(512), nn.ReLU(), nn.Linear(512, n))
        self.netfclip = nn.Sequential(nn.Linear(512, 512), nn.BatchNorm1d(512), nn.ReLU(), nn.Linear(512, n))
        self.netcnnlip = nn.Sequential(
            nn.Conv3d(3, 96, (5, 7, 7), (1, 2, 2), 0), nn.BatchNorm3d(96), R(), nn.MaxPool3d((1, 3, 3), (1, 2, 2)),
            nn.Conv3d(96, 256, (1, 5, 5), (1, 2, 2), (0, 1, 1)), nn.BatchNorm3d(256), R(), nn.MaxPool3d((1, 3, 3), (1, 2, 2), (0, 1, 1)),
            nn.Conv3d(256, 256, (1, 3, 3), padding=(0, 1, 1)), nn.BatchNorm3d(256), R(),
            nn.Conv3d(256, 256, (1, 3, 3), padding=(0, 1, 1)), nn.BatchNorm3d(256), R(),
            nn.Conv3d(256, 256, (1, 3, 3), padding=(0, 1, 1)), nn.BatchNorm3d(256), R(), nn.MaxPool3d((1, 3, 3), (1, 2, 2)),
            nn.Conv3d(256, 512, (1, 6, 6), padding=0), nn.BatchNorm3d(512), R())
    def aud(self, x): return self.netfcaud(self.netcnnaud(x).flatten(1))
    def lip(self, x): return self.netfclip(self.netcnnlip(x).flatten(1))

def load():
    if not os.path.exists(WEIGHTS):
        urllib.request.urlretrieve(URL, WEIGHTS + ".part"); os.rename(WEIGHTS + ".part", WEIGHTS)
    sha = hashlib.sha256(open(WEIGHTS, "rb").read()).hexdigest()
    m = S(); st = m.state_dict()
    for k, v in torch.load(WEIGHTS, map_location="cpu", weights_only=True).items(): st[k].copy_(v)
    return m.eval(), sha

def crops(mp4):
    """224 px face crops per frame, as run_pipeline.crop_video does (box from MediaPipe face mesh, median-smoothed)."""
    import ditto
    from core.aux_models.mediapipe_landmark478 import Landmark478
    lm = Landmark478(ditto.M + "blaze_face.onnx", ditto.M + "face_mesh.onnx", "cpu")
    cap, frames, boxes = cv2.VideoCapture(mp4), [], []
    while True:
        ok, fr = cap.read()
        if not ok: break
        frames.append(fr)
        p = ditto.find_mesh(lm, cv2.cvtColor(fr, cv2.COLOR_BGR2RGB)) if len(frames) % 5 == 1 or not boxes else None
        if p is not None: boxes.append((len(frames) - 1, *p.min(0), *p.max(0)))
    if not boxes: raise SystemExit("no face")
    idx = np.arange(len(frames)); b = np.array(boxes, dtype=float)
    x0, y0, x1, y1 = (np.interp(idx, b[:, 0], b[:, i]) for i in (1, 2, 3, 4))
    s = signal.medfilt(np.maximum(x1 - x0, y1 - y0) / 2, 13); cx = signal.medfilt((x0 + x1) / 2, 13); cy = signal.medfilt((y0 + y1) / 2, 13)
    out, cs = [], 0.4
    for i, fr in enumerate(frames):
        bs = s[i]; bsi = int(bs * (1 + 2 * cs))
        pad = np.pad(fr, ((bsi, bsi), (bsi, bsi), (0, 0)), "constant", constant_values=110)
        my, mx = cy[i] + bsi, cx[i] + bsi
        face = pad[int(my - bs):int(my + bs * (1 + 2 * cs)), int(mx - bs * (1 + cs)):int(mx + bs * (1 + cs))]
        out.append(cv2.resize(face, (224, 224)))
    return out

@torch.no_grad()
def score(model, mp4, vshift=15):
    ims = crops(mp4)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", mp4, "-ac", "1", "-vn", "-acodec", "pcm_s16le", "-ar", "16000", "/tmp/sn.wav"], check=True)
    sr, audio = wavfile.read("/tmp/sn.wav")
    mfcc = np.stack(list(zip(*python_speech_features.mfcc(audio, sr))))
    cct = torch.from_numpy(mfcc[None, None].astype(np.float32))
    imtv = torch.from_numpy(np.stack(ims, 3)[None].transpose(0, 3, 4, 1, 2).astype(np.float32))
    n = min(len(ims), math.floor(len(audio) / 640)) - 5
    vf, af = [], []
    for i in range(0, n, 20):
        r = range(i, min(n, i + 20))
        vf.append(model.lip(torch.cat([imtv[:, :, j:j + 5] for j in r])))
        af.append(model.aud(torch.cat([cct[:, :, :, j * 4:j * 4 + 20] for j in r])))
    vf, af = torch.cat(vf), torch.cat(af)
    afp = torch.nn.functional.pad(af, (0, 0, vshift, vshift)); w = 2 * vshift + 1
    dists = torch.stack([torch.nn.functional.pairwise_distance(vf[[i]].repeat(w, 1), afp[i:i + w]) for i in range(len(vf))], 1)
    md = dists.mean(1); mn, mi = md.min(0)
    return {"clip": pathlib.Path(mp4).name, "offset_frames": int(vshift - mi), "lse_c": round(float(md.median() - mn), 2),
            "lse_d": round(float(mn), 2), "frames": len(ims)}

if __name__ == "__main__":
    model, sha = load(); print("SYNCNET " + json.dumps({"weights_sha256": sha}), flush=True)
    for f in sys.argv[1:]:
        try: print("SYNCNET " + json.dumps(score(model, f)), flush=True)
        except Exception as e: print("SYNCNET " + json.dumps({"clip": f, "error": f"{type(e).__name__}: {e}"}), flush=True)
