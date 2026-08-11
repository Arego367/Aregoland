# Locale-Werkzeuge

Wartungs-Werkzeuge für `src/i18n/locales/*.json`. `de.json` ist die Quelle, die 26
anderen Dateien werden daraus nachgezogen. Alle Skripte laufen aus dem Repo-Wurzel-
verzeichnis und schreiben Zwischenstände nach `/tmp/i18n-work` (überschreibbar mit
`I18N_WORK`).

```
node scripts/i18n/verify.mjs [lang]
```
Zählt je Sprache: vorhanden / fehlend / tot / tokenMismatch / gleich-de / gleich-en.
**`tokenMismatch` muss 0 sein** — jeder `{{platzhalter}}` gehört zeichengenau erhalten.
Mit `lang` schreibt es zusätzlich `<lang>.missing.txt`, `.same.txt`, `.sameen.txt`.

```
node scripts/i18n/dump2.mjs <lang> [sektion,…]
```
Schreibt `<lang>.tsv` mit allen Schlüsseln, die Übersetzung brauchen — sowohl
fehlende (fallen zur Laufzeit auf Deutsch zurück) als auch solche, die noch auf dem
englischen Platzhalter hängen. Spalten: `schlüssel <TAB> deutscher text`.

```
node scripts/i18n/staleage.mjs <lang>
```
Findet **veraltete** Übersetzungen: Texte, die sauber übersetzt aussehen, aber einen
alten deutschen Stand wiedergeben. Kein Rateverfahren — es liest die Git-Historie und
vergleicht, wann sich der deutsche Wert zuletzt geändert hat und wann die Übersetzung.
Zwei Klassen: `de-neuer` (Deutsch wurde nach der Übersetzung geändert) und
`en-veraltet` (die englische Zwischenquelle war selbst alt). Ausgabe `stale_<lang>.json`.
Der Historien-Cache hängt am jüngsten Commit der jeweiligen Datei und rechnet sich
selbst neu — ein alter Cache würde genau die Texte übersehen, um die es geht.

```
node scripts/i18n/latinscan.mjs <lang>
```
Nur für nicht-lateinische Schriften sinnvoll (bg, ru, uk, el, ar): findet lateinische
Reste, die den Exakt-Vergleichen entgehen. Bei Lateinschrift blind — dort nimmt man
`staleage.mjs`.

```
node scripts/i18n/deadkeys.mjs [--keys|--json]
```
Findet Schlüssel in `de.json`, die der Code **nirgends aufruft**. Maßstab ist der
Code-Verweis, nicht die Sichtbarkeit: ein Text hinter einem ausgeschalteten
Schalter (`PAY_ENFORCEMENT_ENABLED`) ist nicht tot, sein Aufruf steht ja da.
Erkennt neben wörtlichen auch **gebaute** Schlüssel (``t(`spaces.role_${r}`)``)
und Zahlformen. Der Bericht trennt bewusst: ganz tote Gruppen (Präfix + alles
darunter — die sichere Löschstufe), Schlüssel, die nur ein Test erwähnt, und
Einzelne in lebenden Gruppen. **Löscht nichts** — das bleibt ein Handgriff mit
Blick drauf.

Wer einen `t()`-Aufruf mit Platzhalter neu anlegt, der eine ganze Sektion
offenhält (``t(`settings.${x}`)``), trägt ihn oben in `RESOLVED` ein, wenn der
Platzhalter aus einer festen Literal-Liste kommt — sonst gilt jeder Schlüssel
der Sektion als lebend und die Prüfung wird stumpf.

```
node scripts/i18n/apply.mjs <lang> <patch.json>
```
Fügt einen flachen `{"punkt.pfad":"Übersetzung"}`-Patch ein. Hält die Datei gültig,
bewahrt die vier Array-Schlüssel (`calendar.months`, `calendar.weekdaysShort`,
`calendar.weekdaysFull`, `help.securityFaqItems`) und wirft Schlüssel raus, die es in
`de.json` nicht mehr gibt.

```
node scripts/i18n/merge_batch.mjs <lang> <patchA,patchB,…> <driftFix>
```
Mischt mehrere Patches zu einem und prüft VOR dem Anwenden gegen die deutsche Quelle:
Token, HTML-Tags, leere Werte, zurückgelassenes Deutsch, Anführungszeichen und den
Launch-Codename. Drift-Korrekturen gewinnen bei Überschneidung.

### `drift.mjs` — ABGERÄUMT, nicht mehr benutzen

Das ältere, signalbasierte Verfahren: es riet an Textmerkmalen, welche Übersetzung
veraltet sein könnte. Bei Arabisch waren 96 % der Treffer Fehlalarm — das ist verbrannte
Zeit. Der Sprachen-Loop hat es deshalb ausdrücklich abgeräumt (`Agenten/Wartungs-Loop.md`);
**`staleage.mjs` ersetzt es vollständig** und ist zugleich genauer und billiger. Die Datei
liegt nur noch hier, um alte Befunde nachvollziehen zu können. In älteren 840er-Schritten
wird sie noch empfohlen — dort gilt der Loop-Eintrag, nicht der Schritt.

## Feste Regeln

* `spaces.worldTitle` bleibt in **allen** Sprachen „World …" — das ist der
  Launch-Codename, keine Übersetzungslücke. (`dashboard.worldComingSoonToast`
  stand hier mit; der Schlüssel ist gelöscht, weil ihn kein Code mehr aufruft.)
* Übersetzt wird aus dem **Deutschen**, nie aus dem Englischen: `en.json` ist an
  einigen Stellen selbst veraltet.
* Marken und Technik bleiben stehen: AL-ID, FSK, EUDI, P2P, QR, S3, WebDAV, IBAN,
  Nest, Premium, Co-Host, Connect, Aregoland, Einheiten wie GB/MB/km/°C.
* Fehlende Übersetzungen sind **kein Fehler**, sondern gewollter Rückstand — neue UI-
  Texte entstehen nur auf Deutsch und werden im Wartungs-Loop nachgezogen.
