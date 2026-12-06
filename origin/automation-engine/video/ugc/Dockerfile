# UGC renderer on CPU: VoxCPM2 (voice) + Ditto (creator) + Chromium (website footage) + FFmpeg (edit).
# No CUDA, no secrets, no public port, no database. Model weights are fetched at run time.
FROM python:3.11-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 curl ca-certificates fonts-dejavu-core fonts-inter fontconfig libgomp1 libatomic1 \
 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==2.8.0 torchaudio==2.8.0 torchcodec==0.7.0 --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir voxcpm==2.0.3 onnxruntime onnx scipy pillow numpy soundfile faster-whisper \
      opencv-python-headless python_speech_features transformers pytest librosa imageio imageio-ffmpeg filetype einops scikit-image tqdm playwright==1.65.1
RUN playwright install --with-deps chromium && fc-list | grep -qi "Inter" && pip freeze
# Ditto inference code (Apache-2.0), pinned. The InsightFace wrappers are deleted: those models are non-commercial.
ARG DITTO=c3e47eee2e626500017a0556b470d6d4182f85e8
RUN mkdir -p /opt/ditto && curl -fsSL "https://codeload.github.com/antgroup/ditto-talkinghead/tar.gz/${DITTO}" \
 | tar -xz -C /opt/ditto --strip-components=1 \
 && rm -rf /opt/ditto/example /opt/ditto/core/aux_models/insightface_det.py /opt/ditto/core/aux_models/insightface_landmark106.py /opt/ditto/core/utils/blend
WORKDIR /app
COPY fetch.py tts.py asr.py ditto.py footage.py edit.py render.py smoke.py demo.json elevenlabs.py syncnet.py lipsync_test.py testset.py timeline.py quality.py hpe_test.py ./
COPY tests ./tests
# Runs the real edit step on a 4 s synthetic clip, so an FFmpeg error fails the build and not a paid run.
RUN python smoke.py && python -m py_compile syncnet.py lipsync_test.py ditto.py quality.py hpe_test.py && python -m pytest -q tests
ENV OMP_NUM_THREADS=8 MKL_NUM_THREADS=8 HF_HOME=/tmp/hf PYTHONUNBUFFERED=1 MALLOC_ARENA_MAX=2
# UGC_SCRIPT=lipsync_test.py or hpe_test.py runs a test instead of the demo.
CMD ["sh", "-c", "exec python ${UGC_SCRIPT:-render.py} demo.json"]
