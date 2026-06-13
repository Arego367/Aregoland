# Anruf-Testplan

## Zweck
Das Telefonieren ist wiederholt bei kleinen Aenderungen leise gebrochen und erst
auf Aras' Handy aufgefallen. Dieser Plan haelt fest, was automatisch geprueft wird
und was ein Mensch (Tester, zuletzt Aras) pruefen muss. **Regel: nach jeder
Aenderung am Anruf-/Chat-Code laeuft erst dieser Plan, bevor eine Version auf ein
echtes Handy geht.**

## Status
`aktiv`

## 1. Automatischer Test (laeuft bei jeder Version)

**Datei:** `tests/call-e2e.spec.ts` — spielt einen ganzen Anruf zwischen zwei
echten `CallManager`-Instanzen durch (echter `RTCPeerConnection`, Fake-Media,
echter Signal-Pfad via `handleSignal`). Die WebRTC-Verbindung kommt per Loopback
wirklich zustande.

**CI:** `.forgejo/workflows/call-tests.yml` — laeuft auf Push, wenn Anruf-/Chat-Code
geaendert wurde (`call-manager`, `p2p-manager`, `p2p-webrtc`, `media-stream-manager`,
`call-tone`, `calls`, `chats`, `use-p2p-handlers`, `ChatScreen`). Bei Rot wird automatisch
eine KZ-Aufgabe an den Developer angelegt — bevor Aras es auf dem Handy merkt.
Nicht-blockierend (haelt den Deploy nicht auf), geteilte Concurrency mit `deploy.yml`
(kein git-Wettlauf).

**Zusaetzlicher Smoke (440ae):** `tests/call-log.smoke.mjs` (`npm run test:calls`) prueft
die In-Chat-Anrufverlauf-Helfer (`buildCallChatMessage`/`appendCallToHistory`/geteilte ID).
Laeuft im CI vor dem Browser-Lauf.

**Lokal ausfuehren:**
```
npx playwright test tests/call-e2e.spec.ts
```

**Abgedeckte Faelle:**
- Voller Anruf Audio: anrufen → klingeln → annehmen → aktiv (beide sehen Remote-Stream) → auflegen → beide idle
- Voller Anruf Video erreicht aktiv
- Anrufer legt auf, BEVOR der Angerufene rangeht → Angerufener muss zurueck auf idle (kein Endlos-Klingeln) — Aras-Fall aus 440l
- Angerufener lehnt ab → Anrufer hoert auf zu klingeln
- Signal faellt in eine Luecke (`send` liefert kurz `false`) → Outgoing-Warteschlange holt es nach, Anruf verbindet doch — die 440-Klasse "Antwort geht verloren"

## 2. Manuelle Pruefung (Tester, auf dem Dev-Build)

Der Tester spielt am laufenden Dev-Build (`dev.aregoland.eu`, signaling-dev:3002)
mit zwei Profilen durch. Read-only fuer den Code, nur Bedienung:
1. A ruft B an (Audio) → B nimmt an → beide hoeren sich, Timer laeuft → A legt auf → bei beiden weg.
2. Dasselbe mit Video → Bild bei beiden, Local-PiP sichtbar.
3. A ruft an, A legt auf, BEVOR B rangeht → bei B verschwindet der eingehende Anruf, kein Haengen.
4. A ruft an, B lehnt ab → bei A "abgelehnt", beide sauber zurueck.
5. B nimmt nicht ab → nach 30 s Klingel-Timeout beenden beide Seiten.
6. Mic-/Kamera-Toggle im aktiven Anruf wirkt auf der Gegenseite.

**In-Chat-Anrufverlauf (440ae) — nach jedem Anruf den Chat oeffnen und pruefen:**
7. Voller Anruf A→B: bei A erscheint im Chat eine Zeile "Ausgehender Anruf · Dauer" mit
   Pfeil-raus-Icon; bei B "Eingehender Anruf · Dauer". Dauer plausibel (Gespraechszeit).
8. Video-Anruf: Zeile zeigt "Ausgehender/Eingehender Videoanruf".
9. A ruft an, B lehnt ab ODER A legt vor Annahme auf: bei B eine ROTE Zeile
   "Verpasster Anruf" (kein Dauer-Wert); bei A "Ausgehender Anruf · Keine Antwort".
10. Verpasster Anruf bei GESCHLOSSENEM Chat von B (Chat war nicht offen): nach dem
    Oeffnen steht die rote "Verpasster Anruf"-Zeile trotzdem im Verlauf; in der
    Menschen-Liste der rote Verpasst-Marker. (Chat offen vs. zu beide pruefen.)
11. Reihenfolge: die Anruf-Zeile steht chronologisch zwischen den Nachrichten,
    Uhrzeit stimmt. Chatverlauf loeschen entfernt auch die Anruf-Zeilen.

## 3. Letzter Check auf echtem Handy (nur Aras — Computer kann das nicht)

Selten, nur wenn Tester + Automat schon gruen sind:
- **Klingelton-KLANG:** normaler Telefon-Klang, KEIN Alarm-/Warnton (440d/440f).
- **Sperrbildschirm:** bei gesperrtem Handy nur Anruf annehmen/ablehnen moeglich,
  NICHT die ganze App bedienbar (440l, Sicherheit).
- **Doppel-Klingeln:** es klingelt nur EINS, nicht App-Ton + System-Ton gleichzeitig (440l).

## Code-Anker
- **Test:** `tests/call-e2e.spec.ts`
- **CI:** `.forgejo/workflows/call-tests.yml`
- **State-Machine:** `src/app/lib/call-manager.ts`
- Siehe auch `docs/calls/voice-video.md`
