"""Pinned, checksum-verified downloads. usage: fetch.py ditto|image   (InsightFace files are deliberately absent.)"""
import hashlib, pathlib, sys, time, urllib.request

D = "https://huggingface.co/digital-avatar/ditto-talkinghead/resolve/e4a2f60328ee7c32af585ac4b3cce299e4c8e254/"
SETS = {
 "ditto": ("/tmp/ditto", [
  (D + "ditto_cfg/v0.4_hubert_cfg_trt.pkl", "be6729ca19e25269c4447d8ff4062e18de053b0f6dd38fdb6ef8166de6e8f3e3"),
  (D + "ditto_onnx/appearance_extractor.onnx", "9f5823888fc155209d69cf5b3ad69502c553eaa500d28f07fd39a340bc5b7eb6"),
  (D + "ditto_onnx/blaze_face.onnx", "9b217128f6b66f7e11dc3673c22be250d72f68f507430817d0754ef1451eb609"),
  (D + "ditto_onnx/face_mesh.onnx", "bbbb49fac007b7cde79b478c680d171969f23f53ae6cdaf6a3b4264fa18c8479"),
  (D + "ditto_onnx/decoder.onnx", "94fca15fe5b67885edebfacbcadcac29e79238ac0d9ffbf0d688391cefb890be"),
  (D + "ditto_onnx/hubert.onnx", "327a5b90c0bfb9df251c9af91d0bea5e6284dbb0a4d02814f1d3ace6b4c2b5aa"),
  (D + "ditto_onnx/landmark203.onnx", "babb139e95a783f0df5d296fc069badc4c7fcdacca0d202b21bcd409dfd2f556"),
  (D + "ditto_onnx/lmdm_v0.4_hubert.onnx", "ea6664518746a1c2e13db496ffe97216da715742be83e069a02cc86873c6dcfc"),
  (D + "ditto_onnx/motion_extractor.onnx", "91bd0c05e9fa2cb4918d32cfe547db1d3f3fbbf79713ffbe207670f422e069a1"),
  (D + "ditto_onnx/stitch_network.onnx", "d3629a08268f1125d60c194e6dbd495126424e8de1112f2fc368170660dde043"),
  (D + "ditto_onnx/warp_network_ori.onnx", "132e9cdbf0e208159d4fcea006272c3f24d7db9e5831e91e9b97fe16afcd40d5"),
 ]),
 "image": ("/tmp/image", [
  ("https://huggingface.co/leejet/Z-Image-Turbo-GGUF/resolve/c61c0e422dc8b541b7548cf33a4ef8302b0f8085/z_image_turbo-Q4_0.gguf",
   "2bc57986874c84f7ec6d02d9d7070a53b0029954a0e38a6e1342eb91095572f5"),
  ("https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/Qwen3-4B-Q4_K_M.gguf",
   "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5"),
  ("https://huggingface.co/Comfy-Org/z_image_turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/vae/ae.safetensors",
   "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38"),
 ]),
}
root, files = SETS[sys.argv[1]]
pathlib.Path(root).mkdir(parents=True, exist_ok=True)
for url, want in files:
    out, t, h = pathlib.Path(root) / url.rsplit("/", 1)[1], time.time(), hashlib.sha256()
    with urllib.request.urlopen(url, timeout=60) as r, open(out, "wb") as f:
        while chunk := r.read(1 << 20): h.update(chunk); f.write(chunk)
    if h.hexdigest() != want:
        out.unlink(); raise SystemExit(f"checksum mismatch: {out.name}")
    print(f"FETCH ok {out.name} {out.exists() and out.stat().st_size} bytes {time.time() - t:.0f}s", flush=True)
