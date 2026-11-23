# ── Stage 1: frontend build ─────────────────────────────────────────────
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
COPY web/ ./
RUN node build.mjs

# ── Stage 2: server bundle ──────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY data ./data
COPY src ./src
RUN node_modules/.bin/esbuild src/server.ts src/worker.ts src/db/migrate.ts \
      --bundle --platform=node --format=esm --target=node22 --packages=external --outdir=dist

# ── Stage 3: runtime ────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
ENV NODE_ENV=production TZ=Asia/Jakarta
WORKDIR /app
RUN apk add --no-cache wget && addgroup -S app && adduser -S app -G app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund 2>/dev/null || npm install --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY --from=web /web/dist ./public
RUN chown -R app:app /app
USER app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/server.js"]
