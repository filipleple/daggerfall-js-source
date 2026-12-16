# The relay image. Build context = the repo root, AFTER `npm run build` (which writes dist/private/relay.mjs and
# app/private/host.mjs); build.sh does both. Only the files Dockerfile.dockerignore lets through are sent.
FROM node:22-bookworm-slim
WORKDIR /srv
# miniflare (and workerd) at the exact versions the desktop app's lockfile pins
COPY app/package.json app/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY dist/private/relay.mjs app/private/host.mjs deploy/labyrinth/server.mjs ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 7777
CMD ["node", "server.mjs"]
