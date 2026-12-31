# Aregoland-Daemon (Card 6.73 — Haus-Knoten). Headless, ohne Frontend.
# 3510cn: built from the repository root (docker-compose.yml: context ..), so
# the image can take the Olm core the web app ships (src/app/lib/core/wasm/);
# Dockerfile.dockerignore next to this file lets in only what is copied below.
# Stage 1: better-sqlite3 nativ kompilieren (Alpine/musl ohne Prebuilds).
FROM node:22-alpine AS builder
WORKDIR /build
RUN apk add --no-cache python3 make g++
COPY daemon/package.json daemon/package-lock.json* ./
RUN npm install --omit=dev

# 3510fm: the forwarder between two of the house's servers (daemon/forwarder/,
# LiveKit's Go library + Pion — THIRD-PARTY.md there). A static program; its
# modules are pinned in go.sum.
FROM golang:1.26-alpine AS forwarder
WORKDIR /src
COPY daemon/forwarder/go.mod daemon/forwarder/go.sum ./
RUN go mod download
COPY daemon/forwarder/forward.go daemon/forwarder/main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /lk-forward .

# Stage 2: schlankes Laufzeit-Image, libstdc++ für better-sqlite3.
FROM node:22-alpine
RUN apk add --no-cache libstdc++

USER node
WORKDIR /home/node/app

COPY --from=builder --chown=node:node /build/node_modules ./node_modules
COPY --chown=node:node daemon/package.json ./
COPY --chown=node:node daemon/index.js daemon/config.js daemon/identity.js daemon/pairing.js daemon/pairing-reach.js daemon/health.js daemon/store.js daemon/ws-client.js daemon/websocket-client.js daemon/storage.js daemon/s3-client.js daemon/handlers.js daemon/livekit-token.js daemon/livekit-room.js daemon/admission.js daemon/wishes.js daemon/wishes-socket.js daemon/wishes-crypto.js daemon/wishes-moderation.js daemon/public-page.js daemon/public-site.js daemon/chat-catchup.js daemon/load.js daemon/upkeep.js daemon/olm-core.js daemon/node-olm.js daemon/member-bundle.js daemon/revocation.js daemon/node-sender-keys.js daemon/house-keys.js daemon/house-records.js daemon/house-state.js daemon/node-mls.js daemon/node-member-line.js daemon/house-lists.js daemon/house-store.js daemon/house-db.js daemon/house-view.js daemon/house-sync.js daemon/node-key-answer.js daemon/node-folder-keys.js daemon/node-admission.js daemon/node-room-tasks.js daemon/node-house-points.js daemon/node-mls-committer.js daemon/call-net.js daemon/forward-process.js daemon/diag.js daemon/websocket-server.js daemon/house-line-server.js daemon/house-rooms.js daemon/house-sync-line.js daemon/house-held.js daemon/house-closed.js daemon/house-wake.js daemon/node-web-push.js daemon/house-blocks.js daemon/house-bans.js daemon/house-mls-epoch.js daemon/house-keys-line.js daemon/house-node-line.js daemon/house-call-line.js daemon/house-servers.js daemon/house-peer-line.js daemon/call-questions.js daemon/house-relay.js daemon/node-storage-settings.js ./
# 3510fm: next to index.js — forward-process.js finds it there (sfu.forward: true).
COPY --from=forwarder --chown=node:node /lk-forward ./lk-forward
COPY --chown=node:node daemon/forwarder/THIRD-PARTY.md ./forwarder-THIRD-PARTY.md
# 3510cn: the Olm core (vodozemac as WebAssembly) — the web app's committed build.
COPY --chown=node:node src/app/lib/core/wasm/aregoland_core.js src/app/lib/core/wasm/aregoland_core_bg.wasm src/app/lib/core/wasm/THIRD-PARTY.md ./olm/
# 3510al: the pairing with proof both ways reuses the Nest's code pieces.
# 4307ai: account-crypto.js imports nest-byte-crypto.js (4307g/4308) — it goes along.
COPY --chown=node:node daemon/nest/account-crypto.js daemon/nest/account-pairing.js daemon/nest/nest-byte-crypto.js ./nest/

# Persistentes Volume — identity.json, daemon.db (Pairing + Replikations-Log).
# Das Verzeichnis vorab als node-User anlegen, BEVOR es zum VOLUME wird: sonst
# erbt das benannte Docker-Volume root-Ownership und der node-User bekommt
# EACCES beim Schreiben von identity.json (Start-Crash, Aufgabe 529i).
RUN mkdir -p /home/node/app/data
VOLUME /home/node/app/data
ENV DAEMON_DATA_DIR=/home/node/app/data

# 3400t: the house's public page (off unless PUBLIC_PAGE_PORT is set). The page
# files (the public page build) come in as a read-only mount, see
# docker-compose.yml.
ENV PUBLIC_PAGE_ASSETS=/home/node/app/public-page
EXPOSE 8780

CMD ["node", "index.js"]
