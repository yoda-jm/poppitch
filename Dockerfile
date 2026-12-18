# PopPitch server: one image with the server (Node, no dependencies) and the built web app.
#   docker build -t poppitch .        (or: docker compose up -d, see compose.yaml)
# Folders (mount them to keep the data):
#   /app/data     the names, pending admin links, the takes singers send (uploads/)
#   /app/songs    the song packages, written by the importer (npm run upload / poppitch-importer)
#   /app/config   config.json: hashed passwords, API token, e-mail settings (may be read-only)
# The server runs as uid/gid 1000 (node): bind-mounted folders must be writable by it.

FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/schema/package.json packages/schema/
COPY tools/importer/package.json tools/importer/
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY packages packages
COPY apps apps
RUN npm run build -w @poppitch/web && find apps/web/dist -name '*.map' -delete

FROM node:24-alpine
WORKDIR /app
COPY --from=build /src/apps/server/src /app/server
COPY --from=build /src/apps/web/dist /app/web
RUN mkdir -p /app/data /app/songs /app/config && chown node:node /app/data /app/songs /app/config
ENV NODE_ENV=production PORT=8080 POPPITCH_DATA=/app/data POPPITCH_SONGS=/app/songs \
    POPPITCH_CONFIG=/app/config POPPITCH_WEB=/app/web
USER node
EXPOSE 8080
VOLUME ["/app/data", "/app/songs", "/app/config"]
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "/app/server/main.ts"]
