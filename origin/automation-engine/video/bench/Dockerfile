# One-shot CPU benchmark: VoxCPM2 (Danish TTS) + wav2arkit (visemes) + Emma sprites -> MP4.
# No CUDA, no secrets, no public port, no database. Runs once and exits (railway.json: restart NEVER).
FROM python:3.11-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 curl ca-certificates fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==2.8.0 torchaudio==2.8.0 torchcodec==0.7.0 --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir voxcpm==2.0.3 onnxruntime scipy pillow numpy soundfile faster-whisper
# Emma Skin (Apache-2.0): image assets only, pinned commit. None of its code is executed.
ARG EMMA=4e20e3d027b1e8522e9235d3aefe910f2417e2b9
RUN mkdir -p /opt/emma && curl -fsSL "https://codeload.github.com/ryanhuge/emma-skin/tar.gz/${EMMA}" \
 | tar -xz -C /opt/emma --strip-components=1 "emma-skin-${EMMA}/assets" "emma-skin-${EMMA}/LICENSE" "emma-skin-${EMMA}/NOTICE"
# wav2arkit (Apache-2.0): ONNX data only, pinned revision + sha256.
ARG W2A=48b7d27a147d4dfcce4c8225b11209ce4cd76e05
RUN mkdir -p /opt/w2a && cd /opt/w2a && for f in config.json wav2arkit_cpu.onnx wav2arkit_cpu.onnx.data; do \
      curl -fsSL -o "$f" "https://huggingface.co/myned-ai/wav2arkit_cpu/resolve/${W2A}/$f"; done \
 && echo "cdecbfad3915dd20b2f0718942d0b8894b2ee11edcc5a9a9da45d29a46af2ed9  wav2arkit_cpu.onnx" | sha256sum -c - \
 && echo "c0f0364673c6e50be126b193e2b56809c16ac6bee4805aea9b8251ce53429bf8  wav2arkit_cpu.onnx.data" | sha256sum -c -
WORKDIR /app
COPY bench.py tts.py asr.py face.py ./
# Ollama taught us this: containers see the host's 48 cores but only get 8 vCPU.
ENV OMP_NUM_THREADS=8 MKL_NUM_THREADS=8 HF_HOME=/tmp/hf PYTHONUNBUFFERED=1 MALLOC_ARENA_MAX=2
CMD ["python", "bench.py"]
