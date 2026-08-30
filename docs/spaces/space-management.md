# Space-Verwaltung

## Zweck
Erstellung und Verwaltung von Gruppen-Raeumen (Spaces) mit Mitgliederverwaltung, Rollen und oeffentlicher Registry.

## Status
`aktiv`

## Code-Anker
- **UI:** `src/app/components/SpacesScreen.tsx` — Space-Erstellung, Drag-to-Sort, Mitgliederverwaltung
- **API:** `src/app/lib/spaces-api.ts` — Oeffentliche Space-Registry, Join-Requests, FSK-Lebenszeichen
- **Gossip:** `src/app/lib/gossip.ts` — Verteilte Zustandssynchronisation

## Datenfluss
Space erstellen → Mitglieder einladen → Gossip-Sync zwischen Mitgliedern → Oeffentliche Spaces optional in Registry registrieren

## Schluessel-Exports
- `PublicSpace` — Typ fuer oeffentliche Spaces
- `registerPublicSpace()` / `unregisterPublicSpace()` — Registry-Verwaltung
- `searchPublicSpaces()` / `fetchPublicTags()` — Suche und Tags
- `sendJoinRequest()` / `fetchJoinRequests()` / `respondJoinRequest()` — Beitrittsprozess
- `maybeHeartbeat()` — Periodischer Heartbeat fuer aktive Spaces
- `maybeFskHeartbeat()` — Lebenszeichen, das eine per Hand gesetzte FSK-Freigabe aktiv haelt (kein Selbst-Freischalten mehr, 366ad)

## Rollen
- **Founder** — Ersteller, hoechste Rechte, kann nicht entfernt werden
- **Admin** — Verwaltungsrechte
- **Guest** — Lese-/Schreibrechte, keine Verwaltung

## Abhaengigkeiten
- Nutzt: [Space-Sync](space-sync.md), [P2P Network](/docs/p2p-network/webrtc.md), [FSK-System](/docs/child-safety/fsk-system.md)
- Genutzt von: [Messaging](/docs/messaging/chat.md)

## FSK-Schutz-Boden (Faelschungsschutz, 524c)
Die Haus-FSK ist der server-seitige Schutz-Anker und laesst sich NICHT per Manipulation senken. `effectiveApprovedFsk(spaceId)` (`signaling-server/server.js`) ist die eine Wahrheit, wie tief ein Haus darf: genau die per Hand gepruefte Freigabe (`FSK_APPROVALS` / Env `AREGOLAND_FSK_APPROVALS`, git-auditierbar, 366ad) UND nur bei frischem Lebenszeichen (<30 Tage), sonst FSK 18.
- `POST /spaces` hebt jede gemeldete `fsk` auf diesen Boden an (`Math.max(requestedFsk, effectiveApprovedFsk)`) und gibt die effektive FSK im Response (`fsk`) zurueck — ein im Body geschicktes `fsk: 6` greift ohne Freigabe nicht, auch nicht per direktem API-Aufruf am UI vorbei.
- `GET /spaces` hebt jeden gelieferten Wert live auf den Boden an und blendet Haeuser aus, die dadurch ueber `max_fsk` rutschen — deckt veraltete/zurueckgenommene Freigaben ab.
- `GET /fsk/status/:id` nutzt denselben Helfer — seit 1266 aber nur noch fuer den Gruender des Hauses (Nachweis in der Query: `?gruender_id&sig&ts[&pubkey]`, vor jedem Nachschlagen).
- Regression: `signaling-server/fsk-space-floor.smoke.mjs`, FSK-Abschnitt in `signaling-server/public-space-auth.smoke.mjs`.

## Einschraenkungen
- FSK-Level bestimmt Zugang zu Spaces (Community-Feature gesperrt unter FSK 16)
- Space-Daten werden nicht zentral gespeichert, nur bei den Mitgliedern
