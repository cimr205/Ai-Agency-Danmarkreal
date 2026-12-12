# ORIGIN Trend Radar: 24/7 loop on Railway. No public port; talks to Ollama and Postgres over
# Railway private networking. Secrets come from Railway Variables (RADAR_DB_URL), never the image.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY radar.mjs run.mjs ./
USER node
CMD ["node", "run.mjs", "--loop"]
