"""Final edit: cuts, slight handheld movement on creator shots, captions, AI label, loudness.
usage: edit.py timeline.json out.mp4   timeline: [{"kind","clip"|"dir","wav","frames","zoom","text","words","card"}]"""
import json, math, pathlib, re, subprocess, sys
import cv2, numpy as np, soundfile as sf

FPS, W, H = 25, 1080, 1920
TL, OUT = json.load(open(sys.argv[1])), sys.argv[2]
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Inter,72,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,6,2,2,100,160,560,1
Style: AI,Inter,34,&H00FFFFFF,&H00FFFFFF,&H73000000,&H73000000,-1,0,0,0,100,100,0,0,3,14,0,7,40,40,150,1
Style: CapBox,Inter,72,&H00FFFFFF,&H00FFFFFF,&H1A000000,&H1A000000,-1,0,0,0,100,100,0,0,3,20,0,2,100,160,560,1
Style: Src,Inter,34,&H00111111,&H00111111,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,3,14,0,9,40,40,150,1
Style: Card,Inter,60,&H00111111,&H00111111,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,3,22,0,2,100,160,430,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
def ts(t):
    c = max(0, round(t * 100)); return f"{c // 360000}:{c // 6000 % 60:02d}:{c // 100 % 60:02d}.{c % 100:02d}"
def line(style, a, b, text): return f"Dialogue: 0,{ts(a)},{ts(b)},{style},,0,0,0,,{re.sub(r'[{}]', '', text)}\n"

def timed(text, words, dur):
    """Script words (never the recogniser's spelling) with the recogniser's timing; by length if the counts differ."""
    script = text.split()
    if len(words) == len(script): return [(w, a, b) for w, (_, a, b) in zip(script, words)], True
    t, end = (words[0][1], words[-1][2]) if words else (0.0, dur)
    step, out = (end - t) / sum(len(w) + 1 for w in script), []
    for w in script:
        out.append((w, t, t + step * (len(w) + 1))); t = out[-1][2]
    return out, False

total = sum(s["frames"] for s in TL) / FPS
ass, t0, audio, exact = HEAD + line("AI", 0, total, "AI-genereret"), 0.0, [], []
for s in TL:
    dur = s["frames"] / FPS
    w, sr = sf.read(s["wav"], dtype="float32")
    assert sr == 48000 and len(w) == s["frames"] * sr // FPS, "audio and picture lengths differ"
    audio.append(w)
    tw, ok = timed(s["text"], s["words"], dur); exact.append(ok)
    groups, cur = [], []
    for x in tw:
        cur.append(x)
        if len(cur) == 4 or x[0][-1] in ".,?!": groups.append(cur); cur = []
    if cur: groups.append(cur)
    for i, g in enumerate(groups):           # each caption stays until the next one, so nothing flickers
        end = groups[i + 1][0][1] if i + 1 < len(groups) else min(dur, g[-1][2] + 0.25)
        ass += line("CapBox" if s["kind"] == "site" else "Cap", t0 + g[0][1], t0 + end, " ".join(x[0] for x in g))
    if s.get("card"): ass += line("Card", t0, t0 + dur, s["card"])
    if s["kind"] == "site": ass += line("Src", t0, t0 + dur, "Fra vores hjemmeside")
    t0 += dur
pathlib.Path("/tmp/edit.ass").write_text(ass)
sf.write("/tmp/edit.wav", np.concatenate(audio), 48000)

# Two passes: measure first, so the second pass is a plain volume change and not a moving one.
def loud(extra=""):
    return f"pan=stereo|c0=c0|c1=c0,loudnorm=I=-14:TP=-1.5:LRA=11{extra}"
m = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", "/tmp/edit.wav", "-af", loud(":print_format=json"), "-f", "null", "-"],
                   capture_output=True, text=True, check=True).stderr
m = json.loads(m[m.rindex("{"):m.rindex("}") + 1])
af = loud(f":measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}"
          f":offset={m['target_offset']}:linear=true")
# Loudness is written to a plain stereo file first: FFmpeg 5.1 refused "loudnorm,aresample" directly into AAC
# ("Cannot select channel layout ... format_out"). The output channels and rate are set explicitly.
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "/tmp/edit.wav", "-af", af, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", "/tmp/loud.wav"], check=True)
enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
    "-i", "/tmp/loud.wav", "-vf", "ass=/tmp/edit.ass,format=yuv420p", "-c:v", "libx264", "-profile:v", "high",
    "-preset", "slow", "-crf", "20", "-maxrate", "3500k", "-bufsize", "7000k", "-threads", "8", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-movflags", "+faststart", OUT], stdin=subprocess.PIPE)

def handheld(img, t, zoom):
    dx = 5 * math.sin(1.45 * t) + 2.5 * math.sin(3.9 * t + 1); dy = 4 * math.sin(1.15 * t + 2) + 2 * math.sin(4.6 * t)
    M = cv2.getRotationMatrix2D((540, 760), 0.18 * math.sin(0.95 * t + .5), zoom); M[0, 2] += dx; M[1, 2] += dy
    return cv2.warpAffine(img, M, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)

n, reused = 0, 0
for s in TL:
    cap, last = (cv2.VideoCapture(s["clip"]), None) if s["kind"] == "creator" else (None, None)
    for i in range(s["frames"]):
        if cap:
            ok, f = cap.read()
            if not ok:
                f = last; reused += 1
            if f is None or f.shape != (H, W, 3): raise SystemExit("creator clip is missing or not 1080x1920")
            last, f = f, handheld(f, n / FPS, s["zoom"])
        else:
            f = cv2.imread(f"{s['dir']}/{i:05d}.jpg")
            if f is None or f.shape != (H, W, 3): raise SystemExit("website frame is missing or not 1080x1920")
        enc.stdin.write(f.tobytes()); n += 1
enc.stdin.close()
if enc.wait(): raise SystemExit("encode failed")
print("EDIT " + json.dumps({"frames": n, "seconds": n / FPS, "repeated_frames": reused, "captions_from_word_times": exact}), flush=True)
if reused > 2: raise SystemExit("too many repeated frames")
