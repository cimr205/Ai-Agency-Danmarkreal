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

---

# Benchmark 2: photoreal portrait + Ditto (2026-11-29, Railway `ugc-bench`, 8 vCPU / 8 GB, no GPU)

Pipeline: Z-Image-Turbo Q4_0 (stable-diffusion.cpp) -> VoxCPM2 -> Ditto (ONNX Runtime CPU) -> FFmpeg label/mux.
Code: `Dockerfile.photo`, `bench_photo.py`, `fetch.py`, `ditto.py`. Deploy with `stage-photo.sh` (see incidents).

| Stage (run 2) | Wall | Peak process RAM (anon) | Cost (list price) |
|---|---|---|---|
| Portrait 864x1536, 8 steps (once per creator) | 1646 s | 4.27 GB | 0.122 USD |
| Voice a: 10 steps, seed 42, 3.84 s audio | 66 s (generation 34.6 s) | 6.29 GB | 0.004 USD |
| Voice b: 25 steps, seed 7, 3.20 s audio | 54 s (generation 42.9 s; model already downloaded) | 6.14 GB | 0.004 USD |
| faster-whisper medium: WER 0.00 for both | 12 s | 1.97 GB | 0.0004 USD |
| Ditto: 96 frames at 25 fps, incl. load, mux, sync check | 187 s (render 148 s = 1.54 s/frame) | 5.03 GB | 0.011 USD |

- Run 2 stages total about 0.14 USD. Run 1's timed-out portrait cost 0.113 USD; its aborted second portrait was not
  measured. Builds, idle time, disk, network, the wrong-image run and the export run are excluded.
- Extrapolation, not measured: 25 s of talking head is about 16 min of Ditto rendering, plus voice and editing.
- Output: 1080x1920, 25 fps, H.264/AAC, 3.84 s. **Not native 1080p**: the portrait is upscaled 1.25x, and Ditto's
  512x512 face render 1.62x.
- The voices differ in both steps and seed, so this does not isolate the effect of steps. WER was tied; voice a
  was used only because it came first. The script and ASR model differ from benchmark 1, so do not compare WER.

## Quality
- Five stills reviewed: photoreal at still level, clear mouth shapes, small head movement, no visible seams.
- The body and background look the same in all five stills (Ditto only redraws the face crop). Longer shots need cuts.
- Sync proxy (mouth opening vs loudness): r = 0.15 at 0 ms, best r = 0.24 with the mouth 80 ms late. Weak, on a short
  clip with a crude method: it **neither confirms nor rules out** good lip-sync. No offset was applied.
- The face-landmark check printed a disagreement of 0.0 (rounded). That is suspiciously exact, so it is not evidence.
- Motion, voice naturalness and lip-sync have **not been judged by a person yet**.

## License gate (publishing stays blocked)
- Apache-2.0 as listed: Ditto code and weights repo, Z-Image-Turbo and its GGUF, Qwen3-4B GGUF, VoxCPM2. The VAE's
  sha256 equals `ae.safetensors` in FLUX.1-schnell, also listed as Apache-2.0. stable-diffusion.cpp is MIT.
- InsightFace det/landmark106 are non-commercial. They are **not downloaded**, and their wrappers are deleted from
  the image. LivePortrait's license requires that replacement for commercial use.
- Not verified: training data (Ditto, Z-Image, VoxCPM2), where Ditto's bundled landmark203, HuBERT, BlazeFace and
  FaceMesh files come from and their licenses, and the faster-whisper/Whisper licenses (QC only).
- The prompt asks for a fictional person and names nobody. No likeness search was done.

## Incidents
1. `railway up` did not apply `railway.json` (deployment metadata: `/Dockerfile`, restart `ON_FAILURE`). The old
   benchmark ran and was stopped, but it had already cleared old files from the volume: the benchmark 1 WAVs and
   summary.json are gone. The clips and stills had been exported, and the numbers are above. This probably also
   explains the earlier restart. The run-once guard does not depend on that setting.
2. Run 1: my 25 min portrait limit hit after 7 of 8 steps (about 190 s each). I stopped the run during portrait 2.
   The limit is now 40 min, and finished portraits are kept and reused.
3. Run 2 finished, but its log has a gap after the Ditto render, so the clip, portrait and sync result were missing.
   An export-only run re-measured sync from the saved MP4 and printed more slowly. All artifacts pass sha256.

## Open
- Owner verdict on voice a/b, motion and lip-sync.
- Not built: a 20-30 s video, product footage, subtitles/CTA edit, `factory.mjs` integration, dashboard approval, n8n.

---

# Demo 1: first complete video (2026-12-01, Railway `ugc-bench`, 8 vCPU / 8 GB, no GPU)

Code: `../ugc/` (`render.py` runs everything; deploy with `ugc/stage.sh`). Output: 26.44 s, 1080x1920, 25 fps, H.264/AAC,
5.34 MB, -14.0 LUFS, true peak -1.4 dB. 3 creator shots and 2 shots of the live public website.
sha256 is in `report.json`. Every automated check passed. They do **not** measure realism.

| Stage | Wall | Cost (list price) |
|---|---|---|
| 8 voice takes (4 lines x 2), VoxCPM2 with the approved voice as reference, peak 6.69 GB | 830 s | 0.054 USD |
| 3 creator clips, Ditto, 339 frames at 1.56-1.67 s/frame, peak 5.06 GB | 577 s | 0.037 USD |
| All measured stages, full render (deployment `57ef07a2`, stopped at the edit) | 1611 s | 0.093 USD |
| Final rerun with cached voices and clips (claims, ASR, footage, edit, final ASR) | 117 s | 0.003 USD |

Not included: builds, idle time, disk, network, QA probes, log export and the one-time portrait.
From these numbers, one new video takes about half an hour of compute. Four a day is feasible on compute time,
but four in a row has not been run, and human review time is not measured.

- **Claims:** 4 of 4 source texts were found on the live page in the same run. CRM follow-up is **not** claimed: the hook
  asks about follow-up, and the answer is the CRM overview shown on the site. This is website footage, not the app.
- **Speech:** word error rate per picked take: 0.00, 0.11, 0.00, 0.06, 0.00. Finished video: 0.10. Words heard
  differently: "regneark", "sedler", "fakturaen", and on the final mix also "I", "leads", "ligger", "spredt". A Danish
  listener must decide whether the voice or the recogniser is wrong.
- **Lip-sync proxy:** r at 0 ms 0.25 / 0.15 / 0.08; best 0.37 / 0.21 / 0.13 with the mouth 160 / 200 / 240 ms late. Weak and
  inconsistent, so it neither confirms nor rules out good sync. No offset applied. The owner approved the sync on the
  3.84 s test clip, not on these clips.
- **Picture:** creator shots get a small synthetic handheld movement; the body itself still does not move. Upscaling is as
  in benchmark 2, plus a 1.05-1.13x crop.
- **Incidents:** (1) build failed: Playwright needs `libatomic1`. (2) The edit failed with "Cannot select channel layout".
  The first explanation (mono input) was wrong; writing the loudness-corrected audio to a stereo file first fixed it.
  `smoke.py` now runs the edit during the build, and it caught the failed fix. (3) The first finished cut passed every
  check but had a call pop-up and labels covering text, found by looking at stills. Floating widgets are now hidden.

## Licenses checked since benchmark 2 (as listed by the projects)
faster-whisper code and `Systran/faster-whisper-medium`: MIT. openai/whisper: MIT, `openai/whisper-medium`: Apache-2.0.
Inter font: OFL-1.1. MediaPipe repository: Apache-2.0, but whether Ditto's BlazeFace/FaceMesh files come from it is not
verified. The source of Ditto's HuBERT and landmark203 files and all training data are still unverified, and no
likeness search was done: `publish_ok` stays false.

## Lip-sync test 1 (deployment c27c3daa, 2026-12-02)
Same portrait (creator-1), same VoxCPM2 audio (voice a), Ditto "before" = gain 1/1, "after" = DITTO_LIP_GAIN 1.5, DITTO_POSE_GAIN 1.4.
SyncNet (syncnet_v2.model sha256 961e8696…, MIT code from joonson/syncnet_python @907c0b5; face crop from MediaPipe, not S3FD):

| line | offset before/after (frames) | LSE-C before → after (higher better) | LSE-D before → after (lower better) | max mouth opening before → after |
|---|---|---|---|---|
| da_calm | 0 / 0 | 6.87 → 6.29 | 7.88 → 9.04 | 0.057 → 0.078 |
| da_excited | 0 / 0 | 7.02 → 6.59 | 7.90 → 8.57 | 0.090 → 0.120 |
| da_pauses | 1 / 1 | 7.04 → 6.50 | 8.17 → 9.11 | |
| da_mbp | 0 / 0 | 7.66 → 7.48 | 7.41 → 8.13 | → 0.093 |
| en | 1 / 1 | 7.65 → 7.18 | 7.79 → 8.96 | 0.077 → 0.107 |
| da_fast (atempo 1.3) | 0 / 0 | 6.65 → 6.04 | 7.87 → 9.01 | 0.065 → 0.099 |
| da_slow (atempo 0.8) | 0 / 0 | 7.49 → 6.91 | 7.50 → 8.63 | 0.072 → 0.106 |

Finding: Ditto's own timing is already on the beat (offset 0–1 frame, LSE-C 6.6–7.7). Gain 1.5 makes the mouth ~35–50 % more
open (easier to see at a distance) but SyncNet rates every clip worse, so the larger shapes match the sound less exactly.
Not yet tested: a milder gain (1.2) and closer framing instead of gain. Ditto ~2.0 s/frame on 8 vCPU in this run.

## Human Performance Engine v1, test 1 (deployment 588c6fe6, 2026-12-06)
Same portrait and same audio files as lip-sync test 1. A = Ditto as is, B = lip gain 1.5 / pose gain 1.4, C = Ditto with the
model's own whole-face expression let through (DITTO_FACE_MIX 0.6 on the 10 keypoints Ditto normally pins to the photo) and a
per-frame emotion sequence from the AudioPerformanceTimeline. No gain in C. Ditto ran at 1.39–1.42 s/frame.

| line | LSE-C A / B / C | LSE-D A / B / C | offset A/B/C | p/b/m closure A / B / C | brow std A / C | identity drift p95 A / C |
|---|---|---|---|---|---|---|
| da_calm | 6.87 / 6.29 / **7.51** | 7.88 / 9.04 / **7.29** | 0/0/0 | 0.83 / 0.83 / 0.83 | .0021 / .0017 | .018 / .013 |
| da_excited | 7.02 / 6.59 / **7.38** | 7.90 / 8.57 / **7.86** | 0/0/0 | 1.00 / 1.00 / 1.00 | .0025 / .0043 | .016 / .014 |
| da_pauses | 7.04 / 6.50 / **7.49** | 8.17 / 9.11 / **7.63** | 1/1/1 | 1.00 / 1.00 / 1.00 | .0020 / .0031 | .013 / .012 |
| da_mbp | 7.66 / 7.48 / **8.01** | 7.41 / 8.13 / **7.01** | 0/0/0 | 0.82 / 0.73 / 0.82 | .0019 / .0018 | .013 / .014 |
| en | 7.65 / 7.18 / **7.99** | 7.79 / 8.96 / **7.56** | 1/1/**0** | 0.62 / 0.25 / **0.75** | .0022 / .0043 | .014 / .017 |
| da_fast | 6.65 / 6.04 / **6.89** | 7.87 / 9.01 / **7.56** | 0/0/0 | 0.64 / 0.45 / 0.64 | .0023 / .0015 | .011 / .011 |
| da_slow | 7.49 / 6.91 / **7.50** | 7.50 / 8.63 / **7.38** | 0/0/0 | 0.73 / 0.55 / **0.82** | .0018 / .0061 | .013 / .015 |

- C has the best SyncNet scores on all 7 lines. B (more mouth) is worst on all 7 and loses p/b/m closures.
- **Bug found:** the timeline's VAD returned no speech for da_calm and da_excited, because a NaN in the last frame's energy
  broke the threshold. Those two lines got a flat neutral emotion, so this run does **not** test calm vs excited. Fixed with a
  regression test; those two lines must be rerun.
- Body and hands: unchanged (Ditto animates the head only). Thresholds are not yet calibrated against real human video.

### Rerun of da_calm / da_excited with the VAD fix (deployment 116aae9c)
Timeline arousal mean: calm 0.35, excited 0.436, so the voice itself is only moderately more excited.
| | LSE-C A / B / C | p/b/m closure A / C | mouth motion in pauses vs speech A / B / C (lower is better) | brow std A / C | head roll std A / C |
|---|---|---|---|---|---|
| da_calm | 6.87 / 6.29 / **7.55** | 1.00 / 1.00 | 0.47 / 0.75 / **0.01** | .0021 / .0016 | 0.154 / 0.116 |
| da_excited | 7.02 / 6.59 / **7.35** | 1.00 / 1.00 | 0.51 / 0.57 / **0.39** | .0025 / .0041 | 0.392 / 0.320 |
Calm-to-excited contrast in brow movement: A 1.2x, C 2.6x. In head roll: A 2.5x, C 2.8x.
