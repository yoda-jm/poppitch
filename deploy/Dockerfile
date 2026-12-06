# PopPitch server image: Node (no dependencies, TypeScript run directly) serving the app, the
# song packages and the take drop box behind the choir's login. The app releases, the packages,
# the login data and the sent takes live in the mounted folder (/srv/poppitch), published by
# `npm run publish:server` or `npm run deploy:vibe`. Build context: this Dockerfile next to a
# server/ folder holding apps/server/src (staged by those scripts).
FROM node:24-alpine
WORKDIR /app
COPY server/ /app/server/
ENV NODE_ENV=production PORT=8080 POPPITCH_ROOT=/srv/poppitch
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Starts as root to hand auth/ and uploads/ of the mounted folder to the node user, then drops to it.
CMD ["node", "--disable-warning=ExperimentalWarning", "/app/server/main.ts"]
