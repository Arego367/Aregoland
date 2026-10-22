# Anruf-Testplan

## Zweck
Das Telefonieren ist wiederholt bei kleinen Aenderungen leise gebrochen und erst
auf Aras' Handy aufgefallen. Dieser Plan haelt fest, was automatisch geprueft wird
und was ein Mensch (Tester, zuletzt Aras) pruefen muss. **Regel: nach jeder
Aenderung am Anruf-/Chat-Code laeuft erst dieser Plan, bevor eine Version auf ein
echtes Handy geht.**

Deckt seit 446 auch die **Nachrichten-Benachrichtigungen** ab (gleiche Weck-Technik
wie der Anruf): Weck-Push, lokale Benachrichtigung, Inhalts-Schalter, Pro-Chat-Stumm,
Ruhezeiten. Die entsprechenden Faelle stehen in Abschnitt 2 und 3.

## Status
`aktiv`

## 1. Automatischer Test (laeuft bei jeder Version)

Zwei Netze, beide im CI (448bn):

**(a) Schneller Smoke — `tests/call-e2e.spec.ts`** — spielt einen ganzen Anruf
zwischen zwei `CallManager`-Instanzen im SELBEN Browser-Kontext durch (echter
`RTCPeerConnection`, Fake-Media, Signale synchron via `handleSignal`). Faengt grobe
Logik-Brueche frueh. Umgeht aber bewusst die Etablierungs-Schicht (WS, DataChannel,
Krypto) — dafuer gibt es Netz (b).

**(b) Echter Zwei-Kontext-Anruf — `tests/call-2ctx-e2e.spec.ts` (448bn)** — schliesst
die Luecke, in der 440/446/447/448 real brachen (Tester 448ax). ZWEI echte Browser-
Kontexte verbinden ihre echten `P2PManager` ueber einen ECHTEN Signaling-Server
(eigener `signaling-server/server.js`-Subprozess auf eigenem Port + temp-DB, wie die
`signaling-server/*.smoke.mjs`) und WebRTC. Der Anruf laeuft komplett ueber den
verschluesselten Chat-DataChannel (`sendCallSignal` → `onCallSignal`), genau wie im
Betrieb. Hermetisch: der Browser-WebSocket wird per Init-Skript-Shim auf den Test-
Server gelenkt (rein test-seitig, KEINE Produkt-Aenderung); `/turn-credentials` → 404
(STUN-only, Loopback verbindet ueber Host-Kandidaten).

**CI (seit 525 — DEPLOY-GATE):** Die Anruf-/Chat-Tests sind jetzt Teil des Kern-
Ablauf-Gates in `.forgejo/workflows/deploy.yml` (Job `core-flows-gate`, kuratierte
Liste in `tests/core-flows-gate.sh`). Es laeuft bei **JEDEM** Push und der Deploy
haengt per `needs` daran: ist ein Anruf-/Chat-/Abgleich-/Anmelde-Test rot, wird
**NICHT deployt** und der Developer bekommt automatisch eine KZ-Aufgabe — die von
Aras freigegebene Verschaerfung (518i/518j) gegenueber dem frueheren, bewusst
nicht-blockierenden Stand. Der fruehere manuelle Anruf-Schnelllauf
`call-tests.yml` ist mit 2981 entfernt (er lief nur noch von Hand, als root auf dem
Bau-Server); die Anruf-Specs laufen lokal (`npx playwright test tests/call-*.spec.ts`).

**Zusaetzlicher Smoke (440ae):** `tests/call-log.smoke.mjs` (`npm run test:calls`) prueft
die In-Chat-Anrufverlauf-Helfer (`buildCallChatMessage`/`appendCallToHistory`/geteilte ID).
Laeuft im CI vor dem Browser-Lauf.

**(c) Wiederbelebung der Verbindung (896)** — die Schicht UNTER Anruf und Chat.
Bricht die WebRTC-Verbindung, waehrend die Signaling-Leitung offen bleibt (Netz-Blip,
Pfadwechsel, Mobilfunk), holt nur die Wiederbelebungs-Treppe sie zurueck. Steht sie
nicht, klingelt kein Anruf und kommt keine Nachricht an — und zwar STILL, beide Seiten
zeigen sich weiter als online. Zwei Netze:
- der TAKT (`src/app/lib/renegotiate-ladder.ts`) ueber 24 h simulierter Zeit — die
  Treppe hoert nie auf, und sie haemmert nicht — hatte einen eigenen Smoke; der Schnitt
  2870a69d hat ihn geloescht.
- `tests/p2p-renegotiate.spec.ts` — dass der P2PManager diesen Takt an ECHTEN
  Verbindungen abfaehrt (zwei Browser-Kontexte, echter Signaling-Server, echtes WebRTC):
  Kanal-Abbruch heilt sich selbst und die gestaute Nachricht kommt an, beide Rollen
  wachen auf, in einen leeren Room feuert die Treppe nicht.

Anlass: die Anruf-Diagnose aus Support-Ticket #89 (Deckblatt 874, echtes Handy). Sie
zeigt reihenweise `renegotiate try=1..5` und danach STUNDEN ohne einen einzigen
Versuch — die Treppe gab nach fuenf Stufen auf. Genau das „mal geht's, mal nicht".

**Lokal ausfuehren:**
```
# Nur die Anruf-Schicht schnell:
npx playwright test tests/call-e2e.spec.ts tests/call-2ctx-e2e.spec.ts
# Das ganze Deploy-Gate (alle vier Kern-Ablaeufe), wie es die CI laeuft:
bash tests/core-flows-gate.sh
```

**Abgedeckte Faelle (a) Smoke:**
- Voller Anruf Audio: anrufen → klingeln → annehmen → aktiv (beide sehen Remote-Stream) → auflegen → beide idle
- Voller Anruf Video erreicht aktiv
- Anrufer legt auf, BEVOR der Angerufene rangeht → Angerufener muss zurueck auf idle (kein Endlos-Klingeln) — Aras-Fall aus 440l
- Angerufener lehnt ab → Anrufer hoert auf zu klingeln
- Signal faellt in eine Luecke (`send` liefert kurz `false`) → Outgoing-Warteschlange holt es nach, Anruf verbindet doch — die 440-Klasse "Antwort geht verloren"

**Abgedeckte Faelle (b) Zwei-Kontext (echter Server + WebRTC):**
- Voller Audio-Anruf: beide Seiten erreichen `active`, auflegen → beide idle. Empfaenger ist NICHT in einem offenen Chat — der Offer kommt ueber den DataChannel an (`onCallSignal`), also genau das "Annehmen uebers Banner".
- Video-Anruf erreicht `active` auf beiden Seiten.
- Angerufener lehnt ab → der `hangup` geht ueber den echten Kanal → Anrufer zurueck auf idle.
- Eltern-Kind, frische Konten (Kind mit `is_child` + `guardians`): Anruf bleibt auf BEIDEN Seiten aktiv, in beide Richtungen — Aras' 448au-Symptom (verschwindet beim Anrufer) wuerde hier rot.

**Nachrichten — automatisch abgedeckt:** Die reine Weck-Mechanik teilt sich den Pfad mit
dem Anruf (`use-p2p-handlers`, `push-wakeup`) und laeuft im selben CI-Lauf. Fuer die
**Anzeige**-Logik der Nachrichten-Benachrichtigung (Inhalts-Schalter, Pro-Chat-Stumm,
Ruhezeiten-Fenster) gibt es noch keinen eigenen Browser-Test; diese Faelle stehen
darum manuell in Abschnitt 2. Reine Logik-Helfer eignen sich fuer einen kuenftigen
Smoke (`quiet-hours.ts` → ist-jetzt-Ruhezeit).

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

**Nachrichten-Benachrichtigung (446) — B hat den Chat ZU, A schreibt:**
12. A schreibt an B → bei B erscheint eine Benachrichtigung. Default (alle
    Inhalts-Schalter AUS): generisch "Du hast eine neue Nachricht" — KEIN Name,
    KEIN Text. Tippen darauf → genau dieser Chat oeffnet sich.
13. Inhalts-Schalter "Wer schreibt" EIN (Mein Konto → Benachrichtigungen) → der
    Absender-Name steht im Titel. Schalter wieder AUS → wieder generisch.
14. Inhalts-Schalter "Inhalt" EIN → eine Vorschau des Texts steht im Body.
    (Absender/Inhalt werden NUR lokal aufgeloest, nie ueber den Push — pruefbar
    daran, dass es nur erscheint, wenn die App den Chat lokal kennt.)
15. Forensik-Hinweis: beim EINschalten eines Inhalts-Schalters erscheint der
    Hinweis, dass Name/Inhalt bei forensischer Geraete-Pruefung auslesbar sein
    koennen (ueberlebt Deinstallation/selbstloeschende Nachrichten).
16. Chat stumm (im Chat-Menue) → A schreibt → KEINE Benachrichtigung; der
    Ungelesen-Zaehler/Marker in der Menschen-Liste laeuft trotzdem still mit.
17. Buendelung: A schickt mehrere Nachrichten kurz nacheinander → bei B EINE
    gebuendelte Benachrichtigung (selber Tag), nicht 10 einzelne Popups.
18. Ruhezeiten ("Nicht stoeren"-Fenster aktiv) → waehrend des Fensters kommt kein
    Ton/Banner; danach wieder normal. Bei Kind-Konto: vom Verwalter gesetzte
    Ruhezeit wirkt ebenso (Kinderschutz).

## 3. Letzter Check auf echtem Handy (nur Aras — Computer kann das nicht)

Selten, nur wenn Tester + Automat schon gruen sind:
- **Klingelton-KLANG:** normaler Telefon-Klang, KEIN Alarm-/Warnton (440d/440f).
- **Sperrbildschirm:** bei gesperrtem Handy nur Anruf annehmen/ablehnen moeglich,
  NICHT die ganze App bedienbar (440l, Sicherheit).
- **Sperrbildschirm-Annehmen OHNE Entsperren (440am):** bei gesperrtem Handy ruft
  jemand an → `Annehmen` tippen, OHNE das Handy zu entsperren. Der Anruf (Ton/Bild)
  kommt durch und laeuft ueber dem Sperrbildschirm. Nach dem Auflegen ist das Handy
  wieder gesperrt (Sperrbildschirm erscheint, restliche App NICHT bedienbar).
  `Ablehnen` raeumt ebenfalls sauber weg, ohne Entsperren.
- **Doppel-Klingeln:** es klingelt nur EINS, nicht App-Ton + System-Ton gleichzeitig (440l).
- **Fremdes Netz / Mobilfunk statt WLAN (896):** denselben Anruf einmal ueber Mobilfunk
  fuehren, auf BEIDEN Seiten. Dort greift der TURN-Notweg (in der Diagnose als
  „ICE relay (TURN-Notweg)" sichtbar) — genau der Pfad, der im WLAN-Labor nie laeuft.
- **Verbindung kommt von selbst zurueck (896):** Anruf/Chat laufen, dann das Netz kurz
  kappen (Flugmodus an/aus) und die App NICHT anfassen. Ohne eigenes Zutun muss binnen
  ein bis zwei Minuten wieder ein Anruf durchkommen. Beleg in der Diagnose (Mein Konto
  → Diagnose → Verbindung): nach den `renegotiate try=…`-Zeilen darf KEINE stille
  Luecke ueber zwei Minuten stehen, solange die Leitung offen ist.
- **Erst-Kontakt aus fremdem Netz (896, Schritt C):** ein Geraet, das noch nie mit dem
  anderen verbunden war, aus einem fremden WLAN/Mobilfunk hinzufuegen und anrufen.

**Nachrichten — nur am echten Handy pruefbar (446):**
- **Gesperrt geweckt:** Handy gesperrt/App beendet, A schreibt → das Handy wacht
  ueber den Weck-Push auf und zeigt die Benachrichtigung. Im gesperrten/beendeten
  Zustand bleibt sie generisch "Du hast eine neue Nachricht" (kein lebender WebView
  zum lokalen Aufloesen) — Tippen oeffnet die App, die P2P reconnectet und den
  echten Chat zeigt.
- **Nachrichten-TON-Klang:** kurzer Nachrichten-Ton, NICHT der Anruf-Klingelton.
- **Sperrbildschirm-Banner:** die Benachrichtigung erscheint am Sperrbildschirm.
- **App-Icon-Zaehler:** ungelesene Nachrichten erscheinen als Badge am App-Icon.

## Code-Anker
- **Test (Smoke):** `tests/call-e2e.spec.ts`
- **Test (Zwei-Kontext, echter Server):** `tests/call-2ctx-e2e.spec.ts`
- **Test (Wiederbelebung):** `tests/p2p-renegotiate.spec.ts`
- **Wiederbelebungs-Takt:** `src/app/lib/renegotiate-ladder.ts` (Timer: `p2p-manager.ts`
  → `scheduleRenegotiate`/`armRenegotiateCleanup`)
- **State-Machine:** `src/app/lib/call-manager.ts`
- **Nachrichten-Notif (Android):** `desktop/tauri-plugin-aregolandnative/android/.../AregolandFcmService.kt`
  (Push-Routing/Wakeup); (Web) `src/sw.ts`
- **Anzeige-Logik:** `src/app/hooks/use-push-routing.ts`,
  `src/app/components/settings/NotificationsTab.tsx`, `src/app/lib/quiet-hours.ts`
- Siehe auch `docs/calls/voice-video.md`
