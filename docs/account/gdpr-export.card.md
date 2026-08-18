# DSGVO Datenexport (Art. 15 + 20)

## Zweck
Strukturierter Export aller Nutzerdaten in einem gängigen, maschinenlesbaren
Format gemäß DSGVO Art. 15 (Auskunft) + Art. 20 (Datenübertragbarkeit). Der
Export ist ein **ZIP-Archiv**: `daten.json` (alle localStorage-Daten + die
server-seitig zum eigenen KONTO gespeicherten Daten), `auskunft.txt` (die acht
Angaben nach Art. 15 Abs. 1 als lesbarer Text) plus ein Ordner
`medien/<mediaId>.<endung>` mit den echten Chat-Medien (Bilder, Videos,
Sprachnachrichten, Anhänge). Fehlt zu einem Verweis der Inhalt, listet
`fehlende-medien.txt` das sichtbar — nichts wird still weggelassen.

## Status
`aktiv`

## Code-Anker
- **Export-Logik:** `src/app/lib/gdpr-export.ts` — `collectGdprExportFull`, `analyzeGdprMedia`, `buildGdprArchive`, `downloadGdprArchive`
- **ZIP selbst gebaut:** `src/app/lib/zip-writer.ts` (Schreiber) + `src/app/lib/zip-reader.ts` (Leser) — store-only, CRC32, ZIP64, keine Fremd-Bibliothek
- **Vorab-Auswahl-Dialog:** `src/app/components/settings/GdprExportDialog.tsx`
- **UI-Einstieg:** `src/app/components/settings/CloudSettingsTab.tsx` — Karte „Datenexport (DSGVO)" in der Wolke
- **Re-Import (Bibliothek, ohne UI):** `importGdprData`, `importGdprExport`, `readGdprFile`

## Datenfluss (Export)
Knopf „Exportieren" → Dialog öffnet, `analyzeGdprMedia()` zählt die Chat-Medien
je Art (Fotos & Videos / Sprachnachrichten / Anhänge) mit Anzahl + Größe → der
Nutzer wählt an/aus, was mitkommt → `downloadGdprArchive()`:
`collectGdprExportFull()` baut `daten.json` (localStorage + Server-Konto, private
Schlüssel entfernt), `buildGdprArchive()` schreibt das ZIP (daten.json + auskunft.txt
+ medien/ + ggf. fehlende-medien.txt) → Browser-Download `aregoland-datenexport-YYYY-MM-DD.zip`.

## Datenfluss (Re-Import — nur Bibliothek, kein UI-Aufruf)
`importGdprData(bytes)` erkennt am Datei-Typ ZIP (neu) vs. reines JSON (alt).
ZIP: liest die `medien/`-Bytes über den ZIP-Leser und schreibt sie **zuerst** in
die Medien-DB (`putChatMedia`), **dann** die Nachrichten (`importGdprExport`);
zählt hinterher je Art, zu wie vielen Verweisen keine Bytes ankamen. Altes JSON:
wie bisher, ohne Medien.

## Medien
- Bytes liegen in `chat-media.ts` (IndexedDB); Nachrichten tragen nur `mediaId`.
- Export holt sie über `getChatMedia` und legt sie als echte Dateien ins `medien/`.
- Auswahl Fotos & Videos / Sprachnachrichten wie beim Sicherungs-Motor
  (`cloud-backup-scope`, gleiche Begriffe `cloudScopePhotos`/`cloudScopeVoice`);
  Anhänge (`file`) sind immer dabei.

## Sicherheit
- Private Keys via `sanitizeExport()` (Allowlist) + `stripPrivateJwksDeep()` (defensives Netz) entfernt
- Der Server-Teil ist seit 1142n **konto-weit** (alle Geräte am selben EUDI-Anker,
  abgespaltene Profile ausgenommen) und umfasst **25 von 40 Tabellen** statt vier —
  Zuschnitt ist die Aufbewahrungs-Tabelle in `Doku/Aregoland.md`. Was hinausgeht,
  steht Spalte für Spalte in `signaling-server/account-export.js` (`EXPORT_TABELLEN`);
  `SELECT *` gibt es nicht mehr, und `account-export-scope.smoke.mjs` wird rot,
  sobald eine Tabelle oder Spalte auftaucht, die niemand eingeordnet hat.
  Draußen bleiben der EUDI-Anker (nur Kategorie mit Zweck; die Frist steht bei
  `auskunft.speicherdauer`) und die Sperren (fester Text, bei jedem wortgleich).
- Das Archiv trägt seit 1142o zusätzlich `auskunft.txt`: die acht Angaben aus
  Art. 15 Abs. 1 DSGVO (Zwecke, Kategorien, Empfänger, Speicherdauer, Rechte,
  Beschwerderecht, Herkunft, automatisierte Entscheidungen) als lesbarer Text.
  Die Sätze kommen vom Server (`export.auskunft`), `renderAuskunft` bricht sie
  nur um — zwei Fassungen derselben Zusage liefen auseinander. Die Fristen
  selbst stehen nicht drin, sondern verweisen auf `aregoland.eu/konto-loeschen`.
- Export + Import laufen komplett lokal — kein Upload, kein Server-Puffer.
  Netzaufrufe sind genau **zwei**, beide holend: `GET /account/export/:device_id`
  für die eigenen Konto-Metadaten und `GET /child-settings/export/:device_id` für
  den Verwalter-Verlauf zum eigenen Konto (`collectGdprExportFull`). Keiner der
  beiden schreibt etwas auf dem Server — der Verwalter-Verlauf bekommt seit 1142g
  beim Eigen-Abruf keine Zeile mehr (nur ein echter Verwalter-Zugriff auf ein
  Kind-Konto wird protokolliert).
- Der signierte Abruf hat eine **Frist von 5 Minuten** (`isTimestampFresh` in
  `signaling-server/server.js`, Fehler `timestamp_expired`/400, geprüft vor der
  Signatur). Beim `GET` stehen Kennung, Zeit, Signatur und Public-Key komplett in
  der Adresse — ohne Frist wäre eine einmal erzeugte Export-Adresse ein dauerhafter
  Schlüssel zu den Konto-Daten. Der Zeitstempel entsteht unmittelbar vor der Anfrage
  (`fetchServerAccountData`), es gibt keinen Wiederhol-Pfad mit alter Adresse.

## Abhängigkeiten
- Keine externen Abhängigkeiten — ZIP-Schreiber/-Leser sind Eigenbau (eiserne Regel „Wir bauen selbst")

## Einschränkungen
- ZIP ist store-only (keine Kompression) — Fotos/Videos/Audio sind ohnehin komprimiert
- Re-Import hat keine Oberfläche (nur Bibliothekscode)
