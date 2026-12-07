# Shadowrun table — production image (see DEPLOY.md).
# Runtime data (tables, registry) lives in /app/runtime and the legacy Foundry assets in /app/data/assets/foundry:
# both are bind-mounted by docker-compose.yml so they survive rebuilds.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Browser bundle (Vite): needs the dev dependencies, only dist/ is kept.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY vite.config.js tsconfig.json ./
COPY client ./client
COPY shared ./shared
RUN npm run build

FROM node:24-alpine
LABEL app=shadowrun-table
ENV NODE_ENV=production \
    PORT=3000 \
    SR_RUNTIME_DIR=/app/runtime \
    SR_BOOTSTRAP_TABLE=none \
    SR_FOUNDRY_LOCAL_PATHS=0 \
    NODE_OPTIONS=--max-old-space-size=384
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY client ./client
COPY --from=build /app/dist ./dist
COPY data/seed ./data/seed
COPY data/packs ./data/packs
COPY data/catalog ./data/catalog
# Map library wall files (data/maplib/<slug>.json); the images are never in the image (.dockerignore, runtime/maplib/images)
COPY data/maplib ./data/maplib
# City map district shapes (data/city/<id>.json, traced by tools/city-districts.ts; the map image itself is a mounted asset)
COPY data/city ./data/city
# Built-in quest packs (data/quests/*.quest.json, original content). Your own packs (quests/) are mounted, never baked in.
COPY data/quests ./data/quests
# The app writes only to the mounted folders; everything else stays root-owned (read-only for the app user).
RUN mkdir -p /app/runtime /app/data/assets/foundry && chown -R node:node /app/runtime /app/data/assets
USER node
# Commit of this build, shown next to the version (server/lib/version.ts): the image has no .git. Last, so a new value
# only rebuilds this layer.
ARG SR_COMMIT=""
ENV SR_COMMIT=$SR_COMMIT
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1
CMD ["node", "server/index.ts"]
