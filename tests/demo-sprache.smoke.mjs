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
 * Aufruf: node tests/demo-sprache.smoke.mjs
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const DATEI = 'src/demo/demo-boot.ts'
const quelle = readFileSync(new URL(`../${DATEI}`, import.meta.url), 'utf8')
const zeilen = quelle.split('\n')

/** Zeile (0-basiert), in der ein Muster zuerst steht — oder -1. */
const zeileMit = (muster) => zeilen.findIndex((z) => muster.test(z))

// 1) Der Wortschatz wird überhaupt angefasst. Gesucht wird der MODUL-PFAD,
//    nicht ein Bezeichner: wer eine Funktion umbenennt, ändert die Zusicherung
//    nicht, wer das Modul gar nicht mehr holt, sehr wohl.
const importZeile = zeileMit(/import\(\s*["']@\/i18n\/i18n["']\s*\)/)
assert.notEqual(
  importZeile,
  -1,
  `${DATEI} holt das Wortschatz-Modul nicht — ein Schreibvorgang in den Speicher ` +
    'kommt im gebauten Bündel immer zu spät (siehe Kopf dieser Datei).',
)

// 2) Und es wird etwas davon AUFGERUFEN. Ein Import allein stellt nichts um.
//    Die Namen kommen aus der Zeile selbst, damit eine Umbenennung nichts bricht.
const zerlegt = zeilen[importZeile].match(/\{([^}]*)\}/)
assert.ok(zerlegt, `${DATEI}: der Wortschatz-Import gibt keine Namen heraus`)
// `default: i18n` und `setLanguage as stelleUm` binden BEIDE einen neuen Namen,
// und in beiden Fällen ist der HINTERE der, unter dem gerufen wird. Ohne das
// `as` wurde dieser Prüflauf bei einer reinen Umbenennung falsch rot — gefunden
// von dem Mutanten, der grün bleiben musste.
const namen = zerlegt[1]
  .split(',')
  .map((teil) => teil.split(/:|\sas\s/).pop().trim())
  .filter(Boolean)
assert.ok(namen.length > 0, `${DATEI}: der Wortschatz-Import bindet keinen Namen`)

const danach = zeilen.slice(importZeile + 1, importZeile + 8).join('\n')
const wirdGerufen = namen.some((n) => new RegExp(`\\b${n}\\s*\\(`).test(danach))
assert.ok(
  wirdGerufen,
  `${DATEI}: der Wortschatz wird geholt, aber nichts davon gerufen (${namen.join(', ')}) — ` +
    'dann bleibt die Sprache im Bündel „unentschieden".',
)

// 3) NACH der Trennung. Davor läge der echte Speicher noch offen, und die Demo
//    schriebe in Aras' Konto.
const trennung = zeileMit(/installDemoIsolation\s*\(/)
assert.notEqual(trennung, -1, `${DATEI}: die Trennung wird nicht aufgerufen`)
assert.ok(
  trennung < importZeile,
  `${DATEI}: der Wortschatz wird VOR der Trennung angefasst — dort ist noch der ` +
    'echte Speicher am Netz.',
)

console.log('ok — der Demo-Einstieg stellt den Wortschatz um, nach der Trennung')
