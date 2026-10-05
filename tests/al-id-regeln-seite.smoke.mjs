// Schlanke Regression für die öffentliche AL-ID-Regeln-Seite (`/al-id-regeln`,
// Deckblatt 1342fb). Die Seite wird aus dem Abschnitt „Deine AL-ID aussuchen" in
// `public/bedienung/2 Mein Konto Bedienung.md` erzeugt (scripts/al-id-regeln-seite.mjs).
//
// WAS HIER STILL KAPUTTGEHEN KANN:
//   * Der Abschnitt wird umbenannt oder verschoben → die Seite ließe sich nicht bauen.
//   * Die Gutschein-Regel verliert ihren Kern: eine fest vorgegebene ID darf
//     `TEAM`/`AREGO` tragen, nie aber Namen der Notfall-Hilfe oder Schimpfwörter.
//   * Der Text verweist auf einen Abschnitt „Wichtig zu wissen", den es nicht gibt.
//
// Lauf: node tests/al-id-regeln-seite.smoke.mjs
import { readFileSync } from 'fs'
import { abschnittHolen, seiteBauen, QUELL_DATEI } from '../scripts/al-id-regeln-seite.mjs'

let failed = 0
function check(name, ok) {
  if (!ok) failed++
  console.log(`${ok ? '✓' : '✗'} ${name}`)
}

const md = readFileSync(new URL(`../${QUELL_DATEI}`, import.meta.url), 'utf-8')

let seite = ''
try {
  seite = seiteBauen(md)
} catch (e) {
  console.log(`✗ die Seite lässt sich bauen — ${e.message}`)
  failed++
}
check('die Seite baut und ist nicht leer', seite.includes('<h1>Deine AL-ID aussuchen</h1>') && seite.length > 2000)

// Nur der Gutschein-Teil: ab „Mit einem Gutschein." bis Ende des Abschnitts.
const abschnitt = abschnittHolen(md)
const ab = abschnitt.indexOf('**Mit einem Gutschein.**')
const gutschein = ab === -1 ? '' : abschnitt.slice(ab)
check('Gutschein-Teil ist da', gutschein.length > 0)
const fest = gutschein.split('\n').find((z) => z.startsWith('* **Auf dem Gutschein steht schon eine fertige ID.**')) || ''
check('fertige ID darf TEAM tragen', fest.includes('`TEAM`'))
check('fertige ID darf AREGO tragen', fest.includes('`AREGO`'))
check('Schimpfwörter gehen nie', /Schimpfwörter[^.]*nie/.test(fest))
check('Notfall-Namen gehen nie', /Namen der Notfall-Hilfe[^.]*nie/.test(fest))
check('Notfall-Namen stehen nicht als erlaubt da', !/(auch|darf)[^.]*`(NOTRUF|POLIZEI|HILFE)`/.test(fest))
check('die Seite trägt die Gutschein-Regel', seite.includes('<code>TEAM</code>') && seite.includes('<code>AREGO</code>'))

check('kein Verweis auf „Wichtig zu wissen" im Abschnitt', !/wichtig zu wissen/i.test(abschnitt))
check('kein Verweis auf „Wichtig zu wissen" auf der Seite', !/wichtig zu wissen/i.test(seite))

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`)
  process.exit(1)
}
console.log('\nalle Prüfungen grün.')
