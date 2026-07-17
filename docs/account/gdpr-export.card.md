# DSGVO Datenexport (Art. 15 + 20)

## Zweck
Strukturierter Export aller Nutzerdaten in einem gängigen, maschinenlesbaren
Format gemäß DSGVO Art. 15 (Auskunft) + Art. 20 (Datenübertragbarkeit). Der
Export ist ein **ZIP-Archiv**: `daten.json` (alle localStorage-Daten + die
server-seitig zum eigenen Gerät gespeicherten Konto-Metadaten) plus ein Ordner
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
Schlüssel entfernt), `buildGdprArchive()` schreibt das ZIP (daten.json + medien/
+ ggf. fehlende-medien.txt) → Browser-Download `aregoland-datenexport-YYYY-MM-DD.zip`.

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
- Export + Import laufen komplett lokal — kein Upload, kein Server-Puffer.
  Einziger Netzaufruf: `GET /account/export/:device_id` für die eigenen Konto-Metadaten.

## Abhängigkeiten
- Keine externen Abhängigkeiten — ZIP-Schreiber/-Leser sind Eigenbau (eiserne Regel „Wir bauen selbst")

## Einschränkungen
- ZIP ist store-only (keine Kompression) — Fotos/Videos/Audio sind ohnehin komprimiert
- Re-Import hat keine Oberfläche (nur Bibliothekscode)
