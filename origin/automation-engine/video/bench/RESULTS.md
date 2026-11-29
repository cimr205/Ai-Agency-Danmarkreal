# CPU benchmark results (Railway, 2026-11-29)

Isolated environment `ugc-bench` (no database, no keys), 8 vCPU (`cpu.max=800000 100000`), 8 GB RAM, no GPU.
Costs use Railway list prices on measured process CPU and anonymous memory. Build, disk and network are excluded.

| Stage | Clip "3s" (2.08 s audio) | Clip "5s" (4.32 s audio, voice reference) | Peak process memory |
|---|---|---|---|
| VoxCPM2 TTS (streaming) | 17.7 s (8.5x audio length) | 70.7 s (16.4x) | 6.28 / 6.39 GB |
| faster-whisper small, word error rate | 0.33 | 0.07 | 0.68 GB |
| Face render + H.264/AAC encode | 10.9 s | 19.4 s | 0.56 GB |

- Total for both clips: **USD 0.008** (estimate). Output: 1080x1920, 30 fps, H.264/AAC, yuv420p. Source art is
  832x1216 upscaled 1.58x, so this is not native 1080p detail.
- **Run 1 failed:** SIGKILL (probably out of memory) at 7.39 GB on clip 2, non-streaming, one process for both
  clips. Run 2 changed three things together (streaming, one process per clip, MALLOC_ARENA_MAX=2) and passed,
  so which of them fixed it is not isolated. Non-streaming clip 1 took 8.2 s and 10.2 s.
- **Restart incident:** `restartPolicyType: NEVER` in railway.json did not prevent a second start of run 1. It was
  stopped by hand, and `bench.py` now refuses to run twice per deployment. Run 2 started once.
- **Unknown:** why clip 2 was slower (length or voice reference), and anything about a 20-30 s script.
  Extrapolating 16.4x to 25 s gives about 7 minutes of TTS. That is an extrapolation, not a measurement.

## Quality (4 stills of the 5s clip reviewed; motion, audio and lip-sync not yet judged by a person)
- Good: distinct open, closed and rounded mouth shapes, jaw moves with the mouth, no visible seams, AI label readable.
- Not UGC: blue hair, blazer, studio backdrop, static framing; only mouth, blinks and slight sway are animated.
- Danish: "kunder glemte I" was heard as "kunne og glemte de", and "ny" as "ydig". Whisper small can be wrong
  itself, so a Danish listener must decide.

## License gate
| Component | Status |
|---|---|
| VoxCPM2 (code + weights) | Apache-2.0, card states commercial use is allowed. Training data not itemised. |
| wav2arkit, wav2vec2-base-960h, LAM_audio2exp | Apache-2.0. LAM training data not checked. |
| Emma Skin code and art | Apache-2.0. NOTICE says the portrait is synthetic (Z-Image Turbo, Qwen-Image-Edit). Veo clips not used. |
| faster-whisper (QC only) | Not part of the output. License not yet checked. |

Not yet cleared for commercial publishing: `publish_ok` stays false.

## Not done
CSM Danish comparison (its card also lists private Danish speech data), Talking Avatar, own creator, product
footage, full 20-30 s video, n8n and dashboard integration.

## Product claim: follow-up exists in code on `main` (not checked in the live app)
`leads.next_followup_at` (baseline migration), overdue follow-ups on `CrmDashboard.tsx`, and
`LeadFollowupAction.tsx` (AI proposes a follow-up task, a person approves it). Real footage needs a demo login
with synthetic data. `e2e/README.md` requires a separate, non-production Supabase project, which the owner must create.
