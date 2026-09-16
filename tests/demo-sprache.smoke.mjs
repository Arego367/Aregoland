/**
 * Der Demo-Modus stellt den laufenden Wortschatz UM — er schreibt ihn nicht bloß
 * in den Speicher (Deckblatt 1703ae).
 *
 * ── WAS SCHIEFGING, und warum es niemand sah ───────────────────────────────
 *
 * Der Demo-Einstieg setzte die Sprache mit `writeLocal("aregoland_language",
 * "de")`, gleich als Erstes und noch vor jedem Inhalt. Am Quelltext ist daran
 * nichts auszusetzen. Im GEBAUTEN Bündel kam es trotzdem immer zu spät:
 * `src/i18n/i18n.ts` legt seine Sprache beim MODUL-IMPORT fest
 * (`i18n.init({ lng: resolveInitialLanguage() })`), und dieses Modul liegt im
 * Stück `unterbau`, das der Einstieg STATISCH zieht — es läuft, bevor
 * `main.tsx` seine erste eigene Zeile ausführt. Kein Schreibvorgang im
 * Demo-Zweig kann früh genug sein, gleich welche Schnittstelle er benutzt.
 *
 * Die Folge war kein halbes Deutsch, sondern ein Wortschatz, der die ganze
 * Sitzung „unentschieden" blieb: „Weather teaser title" statt „Wetter",
 * `lang="en"`, kein einziges Sprach-Stück geladen. Gemessen an der LIVE-App und
 * am selben Stand lokal gebaut; im Dev-Server tritt es NICHT auf, weil dort
 * jedes Modul für sich liegt.
 *
 * ── WARUM DIE QUELLE UND NICHT DAS VERHALTEN ───────────────────────────────
 *
 * Weil es im Dev-Server nicht auftritt, kann kein Prüflauf des Gates es sehen:
 * Phase 2 misst den Dev-Server, und `dist/` gibt es zur Gate-Zeit noch gar
 * nicht — dieselbe Lage wie bei `bundle-split.smoke.mjs`, das aus genau diesem
 * Grund ebenfalls die Quelle prüft. Am Bündel gemessen wurde von Hand: heiler
 * Stand 5 von 5 grün; Umstellung ausgebaut 3 von 3 rot; zurück auf den alten
 * Schreibvorgang 3 von 3 rot; alles umbenannt 3 von 3 grün. Zahlen in Card 0.59.
 *
 * ── WAS HIER FESTGENAGELT WIRD ─────────────────────────────────────────────
 *
 * Nicht ein Name, sondern die Bauform: Der Demo-Einstieg holt das
 * Wortschatz-MODUL (der Pfad ist die Schnittstelle, kein Bezeichner) und RUFT
 * etwas davon auf — und zwar NACH der Trennung. Die Reihenfolge ist kein
 * Ordnungssinn: davor läge der echte Speicher noch offen.
 *
 * SEIT 1966 ÜBER EINE STUFE. `demo-boot.ts` lädt `demo-sprache.ts` nach, und
 * DIE importiert den Wortschatz statisch — ein `import()` direkt auf das
 * Wortschatz-Modul hält der Bau-Wächter an, weil das Modul ohnehin am Start
 * hängt (Kopf von `demo-sprache.ts`). Geprüft wird darum beides: der Einstieg
 * holt die Sprach-Datei hinter der Trennung und ruft sie, und die Sprach-Datei
 * holt den Wortschatz und ruft etwas davon.
 *
 * Aufruf: node tests/demo-sprache.smoke.mjs
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

/** Datei als Zeilen. */
const lies = (datei) => readFileSync(new URL(`../${datei}`, import.meta.url), 'utf8').split('\n')

/**
 * Die Namen, die ein `{ … }`-Import bindet. `default: i18n` und
 * `setLanguage as stelleUm` binden BEIDE einen neuen Namen, und in beiden
 * Fällen ist der HINTERE der, unter dem gerufen wird. Ohne das `as` wurde dieser
 * Prüflauf bei einer reinen Umbenennung falsch rot — gefunden von dem Mutanten,
 * der grün bleiben musste.
 */
const gebunden = (text) => {
  const namen = []
  const vorn = /^\s*(?:const|import)\s+([A-Za-z_$][\w$]*)\s*(?:,|from)/.exec(text)
  if (vorn) namen.push(vorn[1])
  const klammer = text.match(/\{([^}]*)\}/)
  if (klammer) {
    namen.push(...klammer[1].split(',').map((teil) => teil.split(/:|\sas\s/).pop().trim()).filter(Boolean))
  }
  return namen
}
const wirdGerufen = (namen, text) => namen.some((n) => new RegExp(`\\b${n}\\s*\\(`).test(text))

// ── 1) Der Einstieg holt die Sprach-Datei, NACH der Trennung, und ruft sie ──
{
  const DATEI = 'src/demo/demo-boot.ts'
  const zeilen = lies(DATEI)
  const zeileMit = (muster) => zeilen.findIndex((z) => muster.test(z))
  const importZeile = zeileMit(/import\(\s*["']\.\/demo-sprache["']\s*\)/)
  assert.notEqual(importZeile, -1,
    `${DATEI} holt die Sprach-Datei nicht — ein Schreibvorgang in den Speicher kommt im gebauten Bündel immer zu spät (siehe Kopf dieser Datei).`)
  const namen = gebunden(zeilen[importZeile])
  assert.ok(namen.length > 0, `${DATEI}: der Import der Sprach-Datei bindet keinen Namen`)
  assert.ok(wirdGerufen(namen, zeilen.slice(importZeile + 1, importZeile + 4).join('\n')),
    `${DATEI}: die Sprach-Datei wird geholt, aber nichts davon gerufen (${namen.join(', ')})`)
  const trennung = zeileMit(/installDemoIsolation\s*\(/)
  assert.notEqual(trennung, -1, `${DATEI}: die Trennung wird nicht aufgerufen`)
  assert.ok(trennung < importZeile,
    `${DATEI}: die Sprache wird VOR der Trennung angefasst — dort ist noch der echte Speicher am Netz.`)
}

// ── 2) Die Sprach-Datei holt den Wortschatz und stellt ihn um ────────────────
{
  const DATEI = 'src/demo/demo-sprache.ts'
  const zeilen = lies(DATEI)
  const importZeile = zeilen.findIndex((z) => /^import\b.*from\s*["']@\/i18n\/i18n["']/.test(z))
  assert.notEqual(importZeile, -1, `${DATEI} holt das Wortschatz-Modul nicht`)
  const namen = gebunden(zeilen[importZeile])
  assert.ok(namen.length > 0, `${DATEI}: der Wortschatz-Import bindet keinen Namen`)
  assert.ok(wirdGerufen(namen, zeilen.slice(importZeile + 1).join('\n')),
    `${DATEI}: der Wortschatz wird geholt, aber nichts davon gerufen (${namen.join(', ')}) — dann bleibt die Sprache im Bündel „unentschieden".`)
  // Und KEIN Nachladen des Wortschatzes am Start vorbei — genau das hält der Bau an.
  assert.ok(!zeilen.some((z) => /import\(\s*["']@\/i18n\/i18n["']/.test(z)),
    `${DATEI}: holt den Wortschatz per import() — der hängt ohnehin am Start, und der Bau-Wächter hält das an.`)
}

console.log('ok — der Demo-Einstieg stellt den Wortschatz um, nach der Trennung')
