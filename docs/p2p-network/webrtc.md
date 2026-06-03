# WebRTC P2P-Verbindungen

## Zweck
Verwaltet den Lebenszyklus von WebRTC-Verbindungen zwischen Peers fuer Echtzeit-Kommunikation (Chat, Dateien, Anrufe).

## Status
`aktiv`

## Code-Anker
- **Logik:** `src/app/lib/p2p-manager.ts` — P2PManager-Klasse, Multi-Connection-Architektur (eine RTCPeerConnection pro Kontakt)
- **React-Hook:** `src/app/lib/p2p-webrtc.ts` — `useP2PChat()` Hook fuer Komponenten-Integration
- **Typen:** `src/app/types.ts` — P2PStatus, P2PIncomingMessage, P2PIdentityInfo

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
- `useP2PChat()` — React-Hook: Status, sendMessage, sendFile, registerHandler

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
  `app.aregoland.eu` → 46.225.115.51, Ports 3478 UDP/TCP).

Beide stehen in `/root/Aregoland/.env` (gitignored, serverlokal) und werden beim
`vite build` (`restart-frontend.sh`) ins Bundle gebacken. **Fehlt `VITE_TURN_HOST`,
eliminiert der Build den TURN-Block per Dead-Code — das Bundle enthaelt dann nur
STUN, und P2P scheitert sobald die Peers nicht im selben NAT-freundlichen Netz
sind (Heim-Browser ↔ Handy im Mobilfunk).** Genau das war der Ausfall in Aufgabe
358r. Prüfen: `grep -o "turn:" dist-dev/assets/main-*.js` muss Treffer liefern.

`turns:…:5349` (TLS) wird mitgebaut, ist aber inaktiv, solange coturn keinen
Cert/Pkey (`cert=`/`pkey=` in `/etc/turnserver.conf`) und keinen 5349-Listener
hat — der Browser verwirft den toten Eintrag und nutzt `turn:…:3478`. Fuer
UDP-blockierende Netze (nur 443 erlaubt) waere TURN-over-TLS auf 443/5349 ein
Folge-Ausbau.
