# WebRTC P2P-Verbindungen

## Zweck
Verwaltet den Lebenszyklus von WebRTC-Verbindungen zwischen Peers fuer Echtzeit-Kommunikation (Chat, Dateien, Anrufe).

## Status
`aktiv`

## Code-Anker
- **Logik:** `src/app/lib/p2p-manager.ts` — P2PManager-Klasse, Multi-Connection-Architektur (eine RTCPeerConnection pro Kontakt)
- **Komponenten-Integration:** `src/app/hooks/use-p2p-handlers.ts`, `src/app/hooks/use-inbox-listener.ts` — registrieren die Handler am `P2PManager`-Singleton
- **Typen:** `src/app/lib/p2p-manager.ts` — `P2PStatus`, `P2PIncomingMessage`, `P2PIdentityInfo`, `CallSignal`

## Datenfluss
1. Client verbindet per WebSocket zu `/ws-signal` (Signaling-Server)
2. SDP Offer/Answer + ICE Candidates werden ueber WebSocket ausgetauscht
3. ECDH Handshake fuer Session-Key-Ableitung
4. DataChannel fuer verschluesselte Nachrichten (AES-GCM)
5. Optional: MediaStream fuer Audio/Video-Anrufe

## Statusuebergaenge
`connecting` → `waiting` → `handshake` → `connected` → `disconnected` | `error`

## Schluessel-Exports
- `P2PManager` — Klasse: verwaltet mehrere gleichzeitige Peer-Verbindungen
- `buildIceServers()` — TURN-Server-Konfiguration (coturn, Port 3478/5349)
- `P2PManager`-Methoden: `send()`, `sendFile()`, `sendCallSignal()`, `onCallSignal()` — Nachrichten/Dateien/Anruf-Signale ueber den DataChannel

## Abhaengigkeiten
- Nutzt: [E2E-Verschluesselung](e2e-encryption.md), [Signaling](signaling.md)
- Genutzt von: [Messaging](/docs/messaging/chat.md), [Calls](/docs/calls/voice-video.md), [Spaces](/docs/spaces/space-sync.md)

## Einschraenkungen
- Server speichert niemals Nachrichten-Inhalte (nur Signaling-Daten)
- TURN-Server nur als Relay-Fallback, bevorzugt direkte P2P-Verbindung

## Betrieb: TURN-Konfiguration (PFLICHT fuer Cross-NAT)
Der einzige eigene coturn steht seit 19.11.2026 auf dem Relay `relay.aregoland.eu`
(82.165.20.25, IONOS). Auf dem App-Server (46.225.115.51) laeuft keiner mehr: der Dienst
ist dort maskiert (6888, Root-Baustein `coturn-aus` im KZ-Repo).

Die Adressen und die kurzlebigen Zugangsdaten holt die App per `GET /turn-credentials`
vom Signaling-Server; im Bundle steht nichts davon. Der Server liest sie aus
`signaling-server/.env`:

- `TURN_SECRET` — coturn `static-auth-secret` (HMAC-SHA1 der zeitlich begrenzten
  Credentials, TTL 1h). Bleibt auf dem Server.
- `TURN_HOSTS` — Komma-Liste, Reihenfolge = Vorrang (aktuell nur `relay.aregoland.eu`).
  Ist sie gesetzt, zaehlt das aeltere `TURN_HOST` nicht.
- `TURN_443_HOSTS` — Hosts, die TURNS auch auf Port 443 annehmen (nur der Relay:
  nftables leitet 443 auf 5349).
- `STUN_HOST` — ohne Angabe der erste Host aus `TURN_HOSTS`.

**Ohne `TURN_SECRET` oder Host liefert der Server nur STUN, und P2P scheitert, sobald die
Peers nicht im selben NAT-freundlichen Netz sind (Heim-Browser ↔ Handy im Mobilfunk).**

`turns:…:5349` (TURN-over-TLS) nutzt das Let's-Encrypt-Zertifikat des Relays. Der
Deploy-Hook `/etc/letsencrypt/renewal-hooks/deploy/coturn.sh` AUF DEM RELAY kopiert es nach
jeder Erneuerung nach `/etc/coturn/certs/` und startet coturn neu. Damit haben Netze, die
UDP/TCP-3478 blocken, aber TLS zulassen, einen Relay-Fallback.

**Ports:** Auf dem Relay muessen `3478/udp+tcp`, `5349/udp+tcp`, `443/tcp` und die
UDP-Relay-Spanne (`min-port`/`max-port` in `/etc/turnserver.conf`) von aussen offen sein.
Der App-Server braucht keine TURN-Ports, nur `80/tcp`, `443/tcp`, `1612/tcp` (SSH) und
`8443/tcp` (Tuer der KZ-Apps). Der Forgejo-Host (204.168.253.41) braucht nur `80/443/1612`.

**Kein Protokoll mit IP-Adressen (4387):** coturn laeuft mit `log-file=/dev/null`,
`no-stdout-log`, `simple-log`, ohne `syslog` und ohne `verbose` — er sieht die IP jedes
Anrufers, schreibt sie aber nirgends hin. Nachpruefen ohne Root:
`kz-host action relay coturn-log`. Wer zum Debuggen Logging einschaltet,
schaltet es in derselben Sitzung wieder ab (Karte 4, Call transport).

**Wichtige Betriebs-Falle:** Der systemd-Dienst laeuft als `User=turnserver`.
`/etc/turnserver.conf` enthaelt das `static-auth-secret` und muss daher
`root:turnserver 0640` sein (NICHT `root:root`) — sonst kann turnserver die
Config nicht lesen, faellt still auf Defaults zurueck (bindet alle Interfaces,
KEIN Auth-Secret, KEIN `denied-peer-ip`, KEIN 5349) und TURN-Auth bricht beim
naechsten Neustart. Gleiches gilt fuer die Cert-Dateien in `/etc/coturn/`
(`root:turnserver 0640`, Dir `0750`).
