# Model license & capability registry (UGC engine)

Checked 2026-12-06 from the Hugging Face API and GitHub API. "Checked" means the license field and model card text were read. It does not mean a lawyer reviewed them. No component may be used in customer production until its row says **approved**. Today no row says that.

## Candidate generation models (all need a datacenter GPU; none can run on Railway, which has no GPU)

| Model | Exact version | Code license | Weights license | Size | Official hardware figures | Status |
|---|---|---|---|---|---|---|
| Kandinsky-S2V-1.0-Pro | HF `kandinskylab/Kandinsky-S2V-1.0-Pro` @ `34145a8c` (2026-11-03) | MIT (`kandinskylab/kandinsky-s2v`) | MIT (model card) | 42.7 GB single file + encoders and VAE fetched on first run | 1× H100: 189 s of GPU time per 1 s of video at 512×768, peak 46 GiB; HD 1280×768: 773 s per s, 55 GiB; 8 GPUs: 32 s per s | Not run. Distilled variant `Kandinsky-S2V-1.0-Pro-distill` (16 steps instead of 50) not checked yet |
| LongCat-Video-Avatar-1.6 | HF `meituan-longcat/LongCat-Video-Avatar-1.6` @ `acfc6282` (2026-11-13) | MIT (`meituan-longcat/LongCat-Video`) | MIT. The card says "model weights are released under the MIT License" and grants no trademark or patent rights | 77.6 GB (base, int8 base, 2 LoRAs, whisper-large-v3, vocal separator) | Card examples use 2 GPUs (`torchrun --nproc_per_node=2`). FP8/INT8 options, tuned for Hopper (H20/H100/H200/H800). No single-GPU timing table | Not run. **Bundled `vocal_separator/Kim_Vocal_2.onnx` (UVR/MDX) has no license stated. Check it or replace it before production.** Bundled whisper-large-v3 license not re-checked |
| Wan2.2-S2V-14B | HF `Wan-AI/Wan2.2-S2V-14B` @ `dab4e9c5` (2025-09-17) | Apache-2.0 (`Wan-Video/Wan2.2`) | Apache-2.0. The card says "we claim no rights over your generated contents" | 49.1 GB (DiT 32.7 GB, umt5-xxl 11.4 GB, wav2vec2-large-xlsr-53-english 1.3 GB) | Single GPU needs "at least 80GB VRAM" (with offload). Multi-GPU uses FSDP + Ulysses | Not run. Bundled umt5 and wav2vec2 licenses not re-checked |

### What the numbers mean for one 30 s video (estimate from official figures, not measured by us)
- **Kandinsky Pro, one H100:** 30 × 189 s ≈ 95 GPU minutes. At RunPod H100 PCIe list price (2.89 $/h, Secure Cloud, Dec 2026), that is about **4.5 $** of GPU time per take, before retries, model loading and idle time. The distilled variant should be roughly 3× cheaper if quality holds, but that is not measured.
- **LongCat and Wan:** we have no official per-second figure, so we must measure them.

## Current CPU pipeline (Railway, runs today)

| Component | Version | License | Status |
|---|---|---|---|
| Ditto talking head | code `c3e47eee`, weights `e4a2f603` | Apache-2.0 | Runs. Sources of helper files still open (see bench/RESULTS.md) |
| VoxCPM2 TTS | `7936080b` | Apache-2.0 | Runs |
| faster-whisper medium | Systran | MIT | Runs (word times, script check) |
| wav2vec2-xlsr-53-espeak-cv-ft (phonemes) | `2c733782` | Apache-2.0 | Code written (ugc/timeline.py), **not run yet** |
| SyncNet v2 (evaluation only) | joonson/syncnet_python `907c0b5` code, weights sha256 `961e8696…` | MIT (code) | Runs. Used for measurement only, never inside a video |
