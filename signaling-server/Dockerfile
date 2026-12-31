# Stage 1: Build-Deps installieren und better-sqlite3 nativ kompilieren
# (Alpine/musl hat keine prebuilds — wir bauen einmal hier, das Production-Image bleibt
# danach schlank ohne Compiler.)
FROM node:22-alpine AS builder
WORKDIR /build
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Stage 2: Production Image (kein Compiler, kein Python). better-sqlite3.node
# braucht zur Laufzeit libstdc++ aus Alpine (sonst Ladefehler).
FROM node:22-alpine
RUN apk add --no-cache libstdc++

USER node
WORKDIR /home/node/app

COPY --from=builder --chown=node:node /build/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
# ACHTUNG: Die Dateien stehen hier EINZELN, nicht als `COPY . .`. Ein neues Modul,
# das server.js importiert, muss hier mit rein — sonst startet der Container gar
# nicht (ERR_MODULE_NOT_FOUND), und zwar erst im Deploy, nicht beim Testen.
#
# DIESER KOMMENTAR HAT ES NICHT VERHINDERT — am 09.09.2026 fehlte
# transfer-approval.js hier, und der PROD-Container lief 7 h 32 min in einer
# Absturzschleife (06:03:30 bis 13:35:19 UTC, 14193 ERR_MODULE_NOT_FOUND-Zeilen,
# Neustart-Zaehler zuletzt 4726), waehrend Port 3001 gar nichts mehr annahm. Ein Verbot im Kommentar ist kein
# Schutz (S12). Seit 2986p startet scripts/build-start-check.sh den Server vor
# dem Einspielen nur aus den Dateien, die diese Zeilen ins Image kopieren — wer
# ein Modul vergisst, wird beim Einspielen abgewiesen statt im Deploy.
COPY --chown=node:node server.js db.js relay-reach.js house-line-reach.js line-cover.js web-push.js al-id-policy.js al-id-voucher.mjs al-id-exemption.mjs al-id-swap.mjs al-id-hand.mjs space-founder-transfer.mjs space-al-id.mjs al-id-reserved-vorrat.js websocket-server.js eudi-guard.js account-export.js transfer-approval.js server-frame-proof.js support-intake.js support-intake-stub.js support-attachment.js user-stats.js haus-stats.js weather-proxy.js link-lists-proxy.js eudi-sandbox.js space-admission.js call-cap-ticket.js call-guest-ticket.js vault-devices.js call-questions.js apns.js wake-seal.js report-intake.js page-report-routes.js support-outside.js public-wishes.js public-wishes-page.js word-list.js testgeraete.js testgeraete-reset.mjs ./

# Persistentes Volume für SQLite (WAL: Datei wird vom OS-Locking-Layer geteilt
# zwischen den signaling-prod- und signaling-dev-Containern, die beide das gleiche
# /home/node/app/data mounten).
VOLUME /home/node/app/data
ENV DB_PATH=/home/node/app/data/spaces.db
# 2989: der Commit, aus dem das Image gebaut wurde (restart-signaling.sh gibt
# ihn mit); /api/health nennt ihn als `commit`. Leer → er fehlt dort.
ARG SIGNALING_COMMIT=
ENV SIGNALING_COMMIT=$SIGNALING_COMMIT

EXPOSE 3001

CMD ["node", "server.js"]
