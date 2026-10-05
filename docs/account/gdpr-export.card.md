# DSGVO Datenexport (Art. 15 + 20)

## Zweck
Strukturierter Export aller Nutzerdaten in einem gängigen, maschinenlesbaren
Format gemäß DSGVO Art. 15 (Auskunft) + Art. 20 (Datenübertragbarkeit). Der
Export ist ein **ZIP-Archiv**: `daten.json` (alle localStorage-Daten + die
server-seitig zum eigenen KONTO gespeicherten Daten), `auskunft.txt` (die acht
Angaben nach Art. 15 Abs. 1 als lesbarer Text) plus ein Ordner
`medien/<mediaId>.<endung>` mit den echten Chat-Medien (Bilder, Videos,
Sprachnachrichten, Anhänge). Fehlt zu einem Verweis der Inhalt, listet
`fehlende-medien.txt` das sichtbar; konnte ein Server-Teil nicht geholt werden,
sagt `fehlende-daten.txt` welcher und warum — nichts wird still weggelassen.

## Status
`aktiv`

## Code-Anker
- **Export-Logik:** `src/app/lib/gdpr-export.ts` — `collectGdprExportFull`, `analyzeGdprMedia`, `buildGdprArchive`, `downloadGdprArchive`
- **ZIP selbst gebaut:** `src/app/lib/zip-writer.ts` (Schreiber) + `src/app/lib/zip-reader.ts` (Leser) — store-only, CRC32, ZIP64, keine Fremd-Bibliothek
- **Vorab-Auswahl-Dialog:** `src/app/components/settings/GdprExportDialog.tsx` — inkl. Hinweis auf die zwei Signatur-Abfragen bei Passkey-Konten
- **UI-Einstieg:** `src/app/components/settings/CloudSettingsTab.tsx` — Karte „Datenexport (DSGVO)" in der Wolke
- **Re-Import (Bibliothek, ohne UI):** `importGdprData`, `importGdprExport`, `readGdprFile`

## Datenfluss (Export)
Knopf „Exportieren" → Dialog öffnet, `analyzeGdprMedia()` zählt die Chat-Medien
je Art (Fotos & Videos / Sprachnachrichten / Anhänge) mit Anzahl + Größe → der
Nutzer wählt an/aus, was mitkommt → `downloadGdprArchive()`:
`collectGdprExportFull()` baut `daten.json` (localStorage + Server-Konto, private
Schlüssel entfernt), `buildGdprArchive()` schreibt das ZIP (daten.json + auskunft.txt
+ medien/ + ggf. fehlende-daten.txt + ggf. fehlende-medien.txt) → Browser-Download
`aregoland-datenexport-YYYY-MM-DD.zip`.

Die beiden Server-Teile holt `collectGdprExportFull` **nacheinander, nicht per
`Promise.all`** (1178). Beide signieren vorher, und bei einem Passkey-Konto
(`keyType: 'webauthn'`) ist jede Signatur ein `navigator.credentials.get()` —
davon lässt der Browser nur EINE gleichzeitig zu, die zweite scheitert sofort mit
`OperationError: A request is already pending.`. Parallel geholt fiel darum bei
jedem Fingerabdruck-Konto eine der beiden Kategorien still aus dem Export
(nachgestellt mit virtuellem Authenticator in einer Spec, die der Schnitt
2870a69d gelöscht hat).
Der Preis dafür sind zwei Bestätigungen statt einer — vorher war es eine, weil
die zweite gar nicht erst zustande kam. Android-Keystore ist von der Sperre nicht
betroffen (`setUserAuthenticationRequired(false)`, eigene `Signature` je Aufruf).

**Der Dialog kündigt die zwei Abfragen an** (`GdprExportDialog`, `NoticeBox`
tone `info` mit `Fingerprint`-Icon, Text `settings.gdprExportTwoPrompts`) —
aber nur bei `identity.keyType === 'webauthn'`. Android-Keystore und der
Software-Schlüssel signieren ohne Dialog, dort wäre der Satz falsch. Zwei
Abfragen ohne ein Wort davor lesen sich wie „die erste hat nicht geklappt", und
wer die zweite wegdrückt, verliert genau die Kategorie, die dann als Lücke im
Archiv steht. Die Box hängt außerhalb der Medien-Weiche, damit sie auch bei
nicht lesbarem Medien-Speicher steht. Beide Richtungen sind still falsch und
darum waren sie festgenagelt — die Spec dazu hat der Schnitt 2870a69d gelöscht.

## Der Weg ins Haus (Kategorie `beitritte`)
Die Auskunft führt die eigene Beitritts-Anfrage (`aregoland_pending_join_requests`,
samt Haus-Name), die offenen Bitten eines Kindes an seine Verwalter
(`aregoland_child_space_join_wish`) und die zurückgehaltenen Zusagen
(`aregoland_held_join_responses`). Eigene Kategorie statt `spaces`: dort stehen
Häuser, in denen das Konto ist oder war, hier steht, wohin es **will** — und beim
Rückspielen gibt es dazu drei verschiedene Antworten. Der Server-Teil deckt das
nicht ab: `meine_beitritts_anfragen` liefert nur die **noch offenen** Zeilen aus
`join_requests` und ohne Haus-Namen; die beiden anderen Schlüssel haben überhaupt
keine Server-Seite.

## Datenfluss (Re-Import — nur Bibliothek, kein UI-Aufruf)
`importGdprData(bytes)` erkennt am Datei-Typ ZIP (neu) vs. reines JSON (alt).
ZIP: liest die `medien/`-Bytes über den ZIP-Leser und schreibt sie **zuerst** in
die Medien-DB (`putChatMedia`), **dann** die Nachrichten (`importGdprExport`);
zählt hinterher je Art, zu wie vielen Verweisen keine Bytes ankamen. Altes JSON:
wie bisher, ohne Medien.

**Auskunft ≠ Rückspielen.** Der Export zeigt, was da ist; der Import macht es
wieder **wirksam**. Drei Schlüssel kommen darum nicht zurück, und der Grund steht
als Satz in `GDPR_IMPORT_EXCLUDED` (gemeldet über `GdprImportResult.excludedKeys`,
nur für die tatsächlich in der Datei vorgefundenen):
- `aregoland_identity` — der Export **entkernt** sie (Allowlist + `stripPrivateJwksDeep`,
  S3), sie trägt in der Datei nur noch `key_ops: ["verify"]`. Zurückgeschrieben
  überbügelt sie die echte Identität des Geräts, und die App kommt gar nicht mehr
  hoch: weißer Schirm, 0 Elemente im DOM, `software_identity_missing_private_key`
  — ein Neuladen heilt es nicht. Gemessen als Gegenprobenpaar (1714n): dasselbe
  Archiv, ein Unterschied — mit Identität 0 Elemente, ohne Identität 6 Kacheln,
  Kontakte in beiden Läufen zurück. Nur die schlüsselfreien Felder zu übernehmen
  wäre schlechter: `displayName` steht ohnehin in `aregoland_profile`, alles
  Übrige beschreibt genau das Schlüsselpaar, das nicht mitkommt. Der Ausweg steht
  im Grund-Satz (P14): Geräte-Kopplung („Vorhandenes Konto hinzufügen") oder die
  Cloud-Sicherung, wo der Konto-Anker als nicht abwählbare Kategorie liegt.
- `aregoland_child_space_join_wish` — eine alte Bitte stellt die Haus-Kachel
  dauerhaft auf „Verwalter gefragt", ersetzt dort den Beitreten-Knopf und
  unterdrückt sogar den `closed_at`-Ausweg für dieselbe Kachel. Ein „geht nicht"
  ohne Ausweg, erzeugt aus einer Wiederherstellungs-Datei.
- `aregoland_held_join_responses` — Quarantäne, kein Bestand: die Zusage liegt da,
  weil noch nicht feststeht, ob sie echt ist. Zurückgespielt wäre sie wieder
  scharf. Sie hat aus demselben Grund eine eigene 30-Tage-Frist und liegt bewusst
  nicht in der Cloud-Sicherung.

Die Marke selbst **muss** zurück (einziger Beleg, dass dieses Gerät gefragt hat —
ohne sie verwirft der Empfangs-Riegel eine eintreffende Zusage still); eine alte
löst `reconcilePendingRequests` beim Öffnen der Haus-Suche von selbst auf.

`gdprUnhandledExportKeys()` rechnet aus beiden Listen ab, zu welchem exportierten
Schlüssel **keine** Antwort dasteht — zurück oder ausgeschlossen mit Grund. Leer
ist die Zusage, der Gate-Lauf klagt sie ein. Genau dieses Vergessen war beim
Verwalter-Verlauf passiert (im Export seit 1375j, auf der Import-Seite liegen
geblieben); er steht jetzt in `GDPR_KEY_MAP` — dieselbe Antwort, die der echte
Wiederherstellungs-Weg (`restore-choice.ts`, Gruppe `basics`) längst gibt.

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
- **Eine Lücke bleibt nie still** (1178): Beide Holer geben `GdprServerPart`
  zurück — `{data, gap}`. `gap: null` bei Erfolg UND wenn der Server bewusst
  nichts herausgibt (`403`/`404` beim Verwalter-Verlauf: kein Konto-Eintrag oder
  unter FSK 12 liegt er beim Verwalter — dann fehlt nichts). Gesetzt wird `gap`
  nur, wenn wir nicht herankamen: `signature_failed` (Bestätigung abgebrochen),
  `unreachable` (offline/unlesbar), `server_error` (mit Status). Die Lücken
  stehen als `gaps` in `daten.json` und als Klartext in `fehlende-daten.txt`.
  Die Datei wird VOR dem Medien-Ausstieg geschrieben, sonst verschwände der
  Hinweis genau dann, wenn ohnehin schon etwas schiefgeht. Bei einer Auskunft ist
  ein Export, der vollständig aussieht und es nicht ist, der schlimmere Fehler.

## Abhängigkeiten
- Keine externen Abhängigkeiten — ZIP-Schreiber/-Leser sind Eigenbau (eiserne Regel „Wir bauen selbst")

## Einschränkungen
- ZIP ist store-only (keine Kompression) — Fotos/Videos/Audio sind ohnehin komprimiert
- Re-Import hat keine Oberfläche (nur Bibliothekscode)
