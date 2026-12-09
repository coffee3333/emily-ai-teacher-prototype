# syntax=docker/dockerfile:1

# ── Build Stage ───────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Omit package-lock.json when cross-building to avoid platform native binding mismatch.
COPY package.json ./
RUN npm install --include=dev

COPY . .

RUN npm run build

# ── Runtime Stage ─────────────────────────────────────────────────────────────
# Uses Node 22 built-ins only (no production npm deps needed).
FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0
ENV KOKORO_URL=http://emily-voice:8880

COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/package.json ./package.json

USER node
EXPOSE 8080
CMD ["node", "server/index.mjs"]
