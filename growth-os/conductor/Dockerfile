# Growth conductor (Railway). Build from the repository root:
#   docker build -f growth-os/conductor/Dockerfile .
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY supabase/functions/_shared ./supabase/functions/_shared
COPY src/mastra ./src/mastra
COPY growth-os/conductor ./growth-os/conductor
ENV NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "growth-os/conductor/main.ts"]
