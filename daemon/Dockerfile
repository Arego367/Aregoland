# Aregoland-Daemon (Card 6.73 — Haus-Knoten). Headless, ohne Frontend.
# Stage 1: better-sqlite3 nativ kompilieren (Alpine/musl ohne Prebuilds).
FROM node:22-alpine AS builder
WORKDIR /build
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

# Stage 2: schlankes Laufzeit-Image, libstdc++ für better-sqlite3.
FROM node:22-alpine
RUN apk add --no-cache libstdc++

USER node
WORKDIR /home/node/app

COPY --from=builder --chown=node:node /build/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node index.js config.js identity.js pairing.js store.js ws-client.js websocket-client.js storage.js s3-client.js handlers.js livekit-token.js livekit-room.js admission.js wishes.js wishes-socket.js wishes-crypto.js wishes-moderation.js public-page.js public-site.js chat-catchup.js load.js upkeep.js ./
# 3510al: the pairing with proof both ways reuses the Nest's code pieces.
COPY --chown=node:node nest/account-crypto.js nest/account-pairing.js ./nest/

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
