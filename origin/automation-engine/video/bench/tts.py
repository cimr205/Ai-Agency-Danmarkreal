"""VoxCPM2 on CPU. usage: tts.py jobs.json  -> writes wavs, prints one JSON line per step."""
import inspect, json, sys, time
import torch, soundfile as sf
from huggingface_hub import snapshot_download

REV = "7936080b41163874f38610f46f438e2c0757f9fd"
jobs = json.load(open(sys.argv[1]))
torch.set_num_threads(8)
say = lambda **k: print("TTS " + json.dumps(k), flush=True)

t = time.time()
path = snapshot_download("openbmb/VoxCPM2", revision=REV)
say(step="download", s=round(time.time() - t, 1))

# The constructor fills every layer in float32 (~9 GB) before converting to bfloat16, which does not fit
# in 8 GB. Those values are overwritten by the checkpoint, so skip the fill and leave the pages untouched.
torch.nn.Linear.reset_parameters = lambda self: None
torch.nn.Embedding.reset_parameters = lambda self: None
# ... and prove that nothing was left uninitialised (the library loads with strict=False).
missing = []
_load = torch.nn.Module.load_state_dict
def checked(self, sd, *a, **k):
    r = _load(self, sd, *a, **k)
    params = {n for n, _ in self.named_parameters()}
    missing.extend(m for m in r.missing_keys if m in params)
    return r
torch.nn.Module.load_state_dict = checked

from voxcpm import VoxCPM
t = time.time()
kw = dict(load_denoiser=False, optimize=False)
if "device" in inspect.signature(VoxCPM.from_pretrained).parameters:
    kw["device"] = "cpu"
model = VoxCPM.from_pretrained(path, **kw)
say(step="load", s=round(time.time() - t, 1), missing_params=len(missing))
if missing:
    raise SystemExit(f"uninitialised parameters: {missing[:5]}")
sr = model.tts_model.sample_rate

for j in jobs:
    torch.manual_seed(42)
    t = time.time()
    kw = dict(text=j["text"], cfg_value=2.0, inference_timesteps=10, retry_badcase=False, max_len=400)
    if j.get("reference"):
        kw["reference_wav_path"] = j["reference"]
    else:
        kw["text"] = f"({j['voice']}){j['text']}"
    with torch.inference_mode():
        wav = model.generate(**kw)
    sf.write(j["out"], wav, sr)
    dur, took = len(wav) / sr, time.time() - t
    say(step="generate", id=j["id"], audio_s=round(dur, 2), s=round(took, 1), rtf=round(took / dur, 2), sample_rate=sr)
