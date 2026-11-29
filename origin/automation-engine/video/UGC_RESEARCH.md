# Open-source UGC: research (2026-11-29)

**Goal:** 120 Danish creator-led TikTok videos a month at 1080×1920, with a realistic virtual creator,
Danish speech and lip-sync, without paying per second for a video API.

**Hard constraints:**
- Nothing runs on the owner's Mac.
- Railway has **no GPU**.
- Commercial rights must be verified.

## Checked sources (official repositories and docs, 2026-11-29)

| Project | Version / activity | License (code / weights) | Hardware | Danish | Headless |
|---|---|---|---|---|---|
| **Lightricks/LTX-2** (LTX-2.5) | v1.6.3, 2026-11-24 | Apache-2.0 / **LTX-2.x Community License**: paid license only for entities with annual revenue ≥ USD 10 M, so free for AAD today | CUDA GPU. Defaults to 1024×1536 at 24 fps (1080×1920 = light upscale). fp8 + CPU/disk offload exist for low VRAM. Ships `A2VidPipelineTwoStage`: **audio → video** (drive a creator with our own TTS) | Unknown, untested | Yes (Python CLI) |
| **Wan-Video/Wan2.2** | last push 2026-09-21 | Apache-2.0 / Apache-2.0 | CUDA GPU. 5B model ≈ 24 GB. Officially 480p/720p; 1080p needs an extra pass | Speech-to-video (S2V) variant; Danish untested | Yes |
| **deepbeepmeep/WanGP** | v20 (2026-11-17), push 2026-11-26 | **WanGP Community License 2.0**: free to use in a company and outputs may be sold; **no paid SaaS/API/hosted access to WanGP** without a commercial license | CUDA GPU. Low-VRAM engineering ("15 s 1080p H3 on 8 GB VRAM" is the developer's claim) | n/a | Mainly a GUI. **Not usable as the engine of a paid AAD feature** under its license |
| **TMElyralab/MuseTalk** (1.5) | push 2026-11-19 | MIT / "available for any purpose, even commercially". Components keep their own licenses: whisper (MIT), sd-vae-ft-mse, DWPose, S3FD, **face-parse-bisent** (weights from Google Drive, trained on CelebAMask-HQ, which is **non-commercial** → legal check needed) | Real time on a V100 (30 fps). 8 s took ≈ 5 min on a 4 GB RTX 3050 laptop. **Face region is 256×256**, so the mouth area is upscaled at 1080p; README suggests GFPGAN | Language-agnostic audio input (whisper features) | Yes (scripts) |
| **rhasspy/piper** | **archived** (2025-08); successor OHF-Voice/piper1-gpl v1.8.0 | MIT (old) / GPL-3.0 (new); voices vary | CPU, real time. Fine on Railway | `da_DK-talesyntese`: data CC0, but **fine-tuned from the English "lessac" voice, whose data is research-licensed**, so commercial use is unclear | Yes |
| **FFmpeg** | 7.x | LGPL/GPL | CPU. Runs on Railway today | n/a | Yes |
| **HF ZeroGPU** | docs 2026-11 | Hugging Face terms | Half an RTX Pro 6000 Blackwell (**48 GB**). Daily quota: **free account 5 min**, PRO (USD 9/mo) 40 min, extra USD 1 per 10 min. A free account may host 2 ZeroGPU Spaces | n/a | Yes (`gradio_client` from Railway) |

## Findings

1. **Every realistic creator model needs a CUDA GPU.** On Railway's CPUs, LTX-2.5 and Wan2.2 are not
   practical; we would expect hours per clip, and we have not run them. MuseTalk on CPU might be slow but
   possible. That has **not** been benchmarked, and it still needs a creator source video.
2. **Native vs upscaled 1080p.**
   - LTX-2.5 renders 1024×1536 natively, so 1080×1920 involves a small upscale.
   - MuseTalk keeps the source frame but regenerates the mouth area at 256×256, so lips are softer than
     the rest of the frame.
   - FFmpeg composites (product screen captures, captions) are native 1080×1920.
3. **Free GPU exists but is small.** ZeroGPU gives 5 GPU-minutes a day on a free account, and more on PRO.
   Our estimate of 1–2 GPU-minutes per 25 s MuseTalk lip-sync is unmeasured, which is roughly 2–4 videos
   a day free. 4 videos a day reliably needs PRO (USD 9/mo). ZeroGPU is shared, queued and not an SLA.
4. **A Danish voice with clean commercial rights and zero cost is not verified.**
   - Piper's Danish voice is legally unclear.
   - tiny-voca-da (Apache-2.0, CC0 data) is a 2-day-old research preview that ships pickle weights.
   - OpenAI `gpt-audio-mini` via OpenRouter costs about USD 0.01 per video, and its output may be used
     commercially under OpenAI's terms.
5. **Licenses rule out WanGP as the engine of a paid AAD feature.** LTX-2.5 is fine below USD 10 M revenue.
   Wan2.2 is Apache-2.0. MuseTalk is fine except for the face-parsing weights, which need a check.

## Cheapest credible architecture

```
Railway (CPU, existing): Trend Radar → brief/claims check (Ollama) → Danish TTS → FFmpeg edit, captions,
        product captures → technical QC → frame review (Ollama vision) → Postgres → approval queue
                │  audio + creator base clip
                ▼
Hugging Face ZeroGPU Space (owner's account): MuseTalk 1.5 lip-sync (or LTX-2.5 A2Vid for new scenes)
```

1. **One-time:** create one original virtual creator base clip (10–15 s selfie, neutral talking), either
   with LTX-2.5 on ZeroGPU or a single paid generation, and record its provenance.
2. **Per video:** Danish TTS → lip-sync the base clip to the new audio (ZeroGPU) → FFmpeg cuts between
   creator shots and real product captures → captions plus an "AI-genereret" label.
3. **Benchmark** against a full LTX-2.5 A2Vid generation per video (new scene each time, more GPU time).

## Status of a prototype

**Stopped at the GPU step, as instructed.** Running anything realistic needs one of:
- the owner's Hugging Face account and token for a ZeroGPU Space (creating accounts is the owner's call), or
- an approved paid GPU/API.

The CPU parts (queue, claims check, QC, FFmpeg, review) are built and tested in this folder.

## SadTalker (OpenTalker/SadTalker): commercially blocked, not benchmarked (2026-11-29)

- **Code:** Apache-2.0 since v0.0.2. The repo was last pushed 2024-06-26, and the stack is old
  (Python 3.8, torch 1.12). It does have a `--cpu` flag.
- **Model files loaded at inference** (`src/utils/init_path.py`, `src/utils/preprocess.py`,
  `src/face3d/util/load_mats.py`):
  - `wav2lip.pth`: Wav2Lip README says "any form of commercial use is strictly prohibited" (trained on
    the BBC LRS2 dataset).
  - `BFM` / BFM09 (Basel Face Model 2009): only distributed after registration, under a
    non-commercial research license.
  - `epoch_20.pth`: Deep3DFaceRecon, which itself depends on BFM09.
- **Decision:** the code license is fine, but the weights SadTalker cannot run without forbid
  commercial use. It cannot power a sellable AAD feature, so the CPU benchmark was **not** run (no
  Railway spend on a path we may not sell). Swapping those weights means retraining the models, which
  is out of scope.
- **Same check for other paths:**
  - MuseTalk: only its face-parsing weights (CelebAMask-HQ, non-commercial) are a problem, and they are
    replaceable with a landmark-based mouth mask.
  - Rhubarb Lip Sync (MIT): drives 2D mouth shapes only, so it is not suitable for realistic humans.

## Update: Ditto runs on Railway CPU (2026-11-29)

Finding 1 above ("every realistic creator model needs a CUDA GPU") does not hold for antgroup/ditto-talkinghead.
With ONNX Runtime it rendered a 3.84 s photoreal clip on 8 vCPU at 1.54 s/frame, without the non-commercial
InsightFace models. Lip-sync has not been approved by a person, and the license gate is still open. See
`bench/RESULTS.md`, benchmark 2.
