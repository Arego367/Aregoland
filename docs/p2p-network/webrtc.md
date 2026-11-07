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
`buildIceServers()` haengt die TURN-Relays NUR an, wenn BEIDE Build-Env-Variablen
gesetzt sind (`src/app/lib/p2p-manager.ts`, `if (TURN_SECRET && TURN_HOST)`):

- `VITE_TURN_SECRET` — coturn `static-auth-secret` (HMAC-SHA1 der zeitlich
  begrenzten Credentials, TTL 1h).
- `VITE_TURN_HOST` — Hostname, der auf den coturn-Host zeigt (aktuell
  `app.aregoland.eu` → 46.225.115.51, Ports 3478 UDP/TCP + 5349 TLS/DTLS).

Beide stehen in `/root/Aregoland/.env` (gitignored, serverlokal) und werden beim
`vite build` (`restart-frontend.sh`) ins Bundle gebacken. **Fehlt `VITE_TURN_HOST`,
eliminiert der Build den TURN-Block per Dead-Code — das Bundle enthaelt dann nur
STUN, und P2P scheitert sobald die Peers nicht im selben NAT-freundlichen Netz
sind (Heim-Browser ↔ Handy im Mobilfunk).** Genau das war der Ausfall in Aufgabe
358r. Prüfen: `grep -o "turn:" dist-dev/assets/main-*.js` muss Treffer liefern.

`turns:…:5349` (TURN-over-TLS) ist aktiv (Aufgabe 363b). coturn laedt das
Let's-Encrypt-Zertifikat (`cert=/etc/coturn/fullchain.pem`,
`pkey=/etc/coturn/privkey.pem` in `/etc/turnserver.conf`) und oeffnet den
5349-Listener (TLS/TCP + DTLS/UDP). Das Zertifikat (`/etc/letsencrypt/live/aregoland.de/`,
SAN enthaelt `app.aregoland.eu`) wird per Deploy-Hook
`/etc/letsencrypt/renewal-hooks/deploy/coturn.sh` nach jeder Erneuerung in das
coturn-lesbare `/etc/coturn/` kopiert und coturn neu gestartet. Damit haben
Netze, die UDP/TCP-3478 blocken, aber TLS zulassen, einen Relay-Fallback.

**Firewall (Aregoland-Host 46.225.115.51, Hetzner-Cloud-Firewall im Panel — OS-Firewall
ist aus):** Diese Ports MUESSEN von aussen offen bleiben, sonst brechen App oder
netzuebergreifende Anrufe: `80/tcp` (HTTP→HTTPS-Redirect), `443/tcp` (App + WSS-Signaling),
`1612/tcp` (SSH), `3478/udp+tcp` (STUN/TURN), `5349/udp+tcp` (TURN-over-TLS),
`49152–65535/udp` (coturn Relay-Media, `min-port`/`max-port` in `/etc/turnserver.conf`).
Alles andere darf gesperrt bleiben. Die UDP-Relay-Spanne ist coturn-Default (~16k Ports);
bei Bedarf via `min-port`/`max-port` auf eine kleine Spanne eingrenzen, dann nur die in der
Firewall oeffnen. Der Forgejo-Host (204.168.253.41) braucht nur `80/443/1612` — keine TURN-Ports.

**Kein Protokoll mit IP-Adressen (4387):** Beide coturn (App-Server und `relay.aregoland.eu`)
laufen mit `log-file=/dev/null`, `no-stdout-log`, `simple-log`, ohne `syslog` und ohne `verbose` —
coturn sieht die IP jedes Anrufers, schreibt sie aber nirgends hin. Nachpruefen ohne Root:
`kz-host action app coturn-log` bzw. `… relay coturn-log`. Wer zum Debuggen Logging einschaltet,
schaltet es in derselben Sitzung wieder ab (Karte 4, Call transport).

**Wichtige Betriebs-Falle:** Der systemd-Dienst laeuft als `User=turnserver`.
`/etc/turnserver.conf` enthaelt das `static-auth-secret` und muss daher
`root:turnserver 0640` sein (NICHT `root:root`) — sonst kann turnserver die
Config nicht lesen, faellt still auf Defaults zurueck (bindet alle Interfaces,
KEIN Auth-Secret, KEIN `denied-peer-ip`, KEIN 5349) und TURN-Auth bricht beim
naechsten Neustart. Gleiches gilt fuer die Cert-Dateien in `/etc/coturn/`
(`root:turnserver 0640`, Dir `0750`). Echter `turns:5349` 443/TLS-Fallback waere
ein Folge-Ausbau (kollidiert mit nginx auf 443).
