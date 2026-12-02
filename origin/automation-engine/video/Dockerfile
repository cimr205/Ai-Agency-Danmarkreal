# ORIGIN Video Factory: 24/7 worker on Railway. No public port. Talks to Ollama + Postgres over private networking.
# Secrets (FACTORY_DB_URL) come from Railway Variables, never the image.
FROM mcr.microsoft.com/playwright:v1.65.1-noble
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-inter python3-venv ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
# Danish TTS: Piper (GPL-3.0 tool, used as a program; its output is not GPL).
RUN python3 -m venv /opt/piper && /opt/piper/bin/pip install --no-cache-dir piper-tts==1.8.0
ENV PATH="/opt/piper/bin:${PATH}"
# Voice pinned to a repo revision and verified by sha256. NOTE: commercial rights unverified (see PUBLISH_BLOCK).
ARG VOICE_REV=7d1912925c997866f80a3948d2122926c87a6058
RUN mkdir -p /opt/voices && cd /opt/voices \
 && curl -fsSL -o da_DK-talesyntese-medium.onnx "https://huggingface.co/rhasspy/piper-voices/resolve/${VOICE_REV}/da/da_DK/talesyntese/medium/da_DK-talesyntese-medium.onnx" \
 && curl -fsSL -o da_DK-talesyntese-medium.onnx.json "https://huggingface.co/rhasspy/piper-voices/resolve/${VOICE_REV}/da/da_DK/talesyntese/medium/da_DK-talesyntese-medium.onnx.json" \
 && echo "b9271efd25f7b8494bbd28d48dd675c8c119daa284f3ee488008935f515f1241  da_DK-talesyntese-medium.onnx" | sha256sum -c -
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY brief.mjs factory.mjs ./
ENV PIPER_VOICE=/opt/voices/da_DK-talesyntese-medium.onnx FACTORY_WORK=/tmp
USER pwuser
CMD ["node", "factory.mjs", "--loop"]
