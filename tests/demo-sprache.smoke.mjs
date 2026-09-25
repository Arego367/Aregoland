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
 * WHAT IS DRIVEN, NOT READ (2373b). The shape checks above matched raw
 * lines, so a commented-out `await setLanguage("de")` or `await
 * stelleDemoSpracheUm()` kept the wording and the run green (1352h). The
 * bundle is still not there at gate time, but the two functions are: 1b cuts
 * `startDemoMode` out of demo-boot.ts and drives it (the dynamic import is
 * routed to the test, see `mitLader`) — the language file must be loaded
 * only after the isolation stands, its function called and awaited (a
 * failure must abort the demo). 2b drives `stelleDemoSpracheUm` itself: with
 * an English vocabulary it must store the key AND switch to "de"; with a
 * German one it must not switch; a failed store must throw. Measured mutants
 * (each red twice): the setLanguage line commented out, `if (false)` in front
 * of it, `void setLanguage("de")` -> 2b; `await stelleDemoSpracheUm();`
 * commented out, `void stelleDemoSpracheUm();` -> 1b; the language block moved
 * before `installDemoIsolation` -> 1.
 *
 * Aufruf: node tests/demo-sprache.smoke.mjs
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { ts, cut, drive, findAll, settle } from './harness/source-reader.mjs'
import { warnPoint } from './gate-warn-point.mjs'
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

/**
 * The cut text with every dynamic `import(…)` routed to `__lade(…)`, a name
 * the test hands into the drive's scope — so the drive decides what a
 * dynamic import delivers (a `new Function` cannot resolve a relative
 * `import()`). Local to this test (2373b).
 */
const mitLader = ({ text, node, sf }) => {
  // The cut text ends where the node ends (a declaration is rebuilt from its
  // name on), so offsets are counted back from the end.
  const start = node.end - text.length
  const orte = findAll(node, (n) => ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword)
    .map((n) => n.expression.getStart(sf) - start)
    .sort((a, b) => b - a)
  let aus = text
  for (const o of orte) aus = aus.slice(0, o) + '__lade' + aus.slice(o + 'import'.length)
  return aus
}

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
  warnPoint(importZeile !== -1,
    `${DATEI} holt die Sprach-Datei nicht — ein Schreibvorgang in den Speicher kommt im gebauten Bündel immer zu spät (siehe Kopf dieser Datei).`)
  const namen = gebunden(zeilen[importZeile] ?? '')
  warnPoint(namen.length > 0, `${DATEI}: der Import der Sprach-Datei bindet keinen Namen`)
  warnPoint(wirdGerufen(namen, zeilen.slice(importZeile + 1, importZeile + 4).join('\n')),
    `${DATEI}: die Sprach-Datei wird geholt, aber nichts davon gerufen (${namen.join(', ')})`)
  const trennung = zeileMit(/installDemoIsolation\s*\(/)
  warnPoint(trennung !== -1, `${DATEI}: die Trennung wird nicht aufgerufen`)
  warnPoint(trennung < importZeile,
    `${DATEI}: die Sprache wird VOR der Trennung angefasst — dort ist noch der echte Speicher am Netz.`)
}

// ── 1b) Driven: startDemoMode loads the language file after the isolation,
//        calls it and waits for it ──────────────────────────────────────────
{
  const DATEI = 'src/demo/demo-boot.ts'
  const geschnitten = cut(DATEI, 'startDemoMode')
  assert.ok(geschnitten.text, `${DATEI}: startDemoMode not found`)
  const text = mitLader(geschnitten)

  /** One run of the real startDemoMode; `sprache` stands in for stelleDemoSpracheUm. */
  const lauf = async ({ trennungWirft = false, sprache = async () => {} } = {}) => {
    const spur = []
    const umstellen = { rufe: 0, fertig: false }
    const scope = {
      installDemoIsolation: async () => { spur.push('isolation'); if (trennungWirft) throw new Error('isolation failed'); spur.push('isolation-ok') },
      showAbort: () => { spur.push('abort') },
      DEMO_MARKER: 'demo',
      __lade: async (pfad) => {
        spur.push(`import ${pfad}`)
        if (pfad === './demo-sprache') {
          return { stelleDemoSpracheUm: async () => { umstellen.rufe++; spur.push('language'); await sprache(); umstellen.fertig = true } }
        }
        if (pfad === './demo-data') return { seedDemoAccount: async () => { spur.push('seed') } }
        throw new Error(`unexpected import ${pfad}`)
      },
      sichtAus: () => 'neu',
      SICHT_NEU: 'neu',
      window: { location: { search: '' } },
      installDemoBackTrap: () => {},
      startDemoStelleMeldung: () => {},
    }
    const ergebnis = await drive(text, scope, { strict: true }).value()
    return { ergebnis, spur, umstellen }
  }

  const heil = await lauf()
  assert.equal(heil.ergebnis, true, `${DATEI}: counter-probe — the driven startDemoMode does not finish (${heil.spur.join(' > ')})`)
  assert.ok(heil.spur.includes('isolation-ok'), `${DATEI}: counter-probe — the driven startDemoMode does not reach the isolation`)
  assert.equal(heil.umstellen.rufe, 1,
    `${DATEI}: the demo does not call the language switch (${heil.umstellen.rufe} calls) — in the bundle the vocabulary stays "undecided" (see the head of this file).`)
  assert.ok(heil.spur.indexOf('isolation-ok') < heil.spur.indexOf('import ./demo-sprache'),
    `${DATEI}: the language is touched BEFORE the isolation stands — the real storage is still live there (${heil.spur.join(' > ')}).`)

  // Awaited: a switch that fails must abort the demo, not leave it in raw keys.
  const kaputt = await lauf({ sprache: async () => { throw new Error('language chunk failed') } })
  assert.ok(kaputt.umstellen.rufe === 1 && kaputt.ergebnis === false && kaputt.spur.includes('abort'),
    `${DATEI}: a failing language switch does not abort the demo — its result is not awaited (${kaputt.spur.join(' > ')}).`)

  // Without isolation, nothing of the language is touched.
  const ohne = await lauf({ trennungWirft: true })
  assert.ok(ohne.ergebnis === false && !ohne.spur.some((e) => e.startsWith('import')),
    `${DATEI}: with the isolation failing, the language file is still loaded (${ohne.spur.join(' > ')}).`)
}

// ── 2) Die Sprach-Datei holt den Wortschatz und stellt ihn um ────────────────
{
  const DATEI = 'src/demo/demo-sprache.ts'
  const zeilen = lies(DATEI)
  const importZeile = zeilen.findIndex((z) => /^import\b.*from\s*["']@\/i18n\/i18n["']/.test(z))
  warnPoint(importZeile !== -1, `${DATEI} holt das Wortschatz-Modul nicht`)
  const namen = gebunden(zeilen[importZeile] ?? '')
  warnPoint(namen.length > 0, `${DATEI}: der Wortschatz-Import bindet keinen Namen`)
  warnPoint(wirdGerufen(namen, zeilen.slice(importZeile + 1).join('\n')),
    `${DATEI}: der Wortschatz wird geholt, aber nichts davon gerufen (${namen.join(', ')}) — dann bleibt die Sprache im Bündel „unentschieden".`)
  // Und KEIN Nachladen des Wortschatzes am Start vorbei — genau das hält der Bau an.
  warnPoint(!zeilen.some((z) => /import\(\s*["']@\/i18n\/i18n["']/.test(z)),
    `${DATEI}: holt den Wortschatz per import() — der hängt ohnehin am Start, und der Bau-Wächter hält das an.`)
}

// ── 2b) Driven: stelleDemoSpracheUm stores the key AND switches ─────────────
{
  const DATEI = 'src/demo/demo-sprache.ts'
  const geschnitten = cut(DATEI, 'stelleDemoSpracheUm')
  assert.ok(geschnitten.text, `${DATEI}: stelleDemoSpracheUm not found`)
  const lauf = async ({ sprache, abgelegt = true }) => {
    const spur = []
    const i18n = { language: sprache }
    const scope = {
      LANGUAGE_KEY: 'test-language-key',
      writeLocal: (k, v) => { spur.push(`store ${k}=${v}`); return abgelegt },
      i18n,
      setLanguage: async (code) => { spur.push(`switch ${code}`); await Promise.resolve(); i18n.language = code; spur.push('switched') },
    }
    let fehler = null
    try { await drive(geschnitten.text, scope, { strict: true }).value() } catch (e) { fehler = e }
    return { spur, fehler, i18n }
  }

  const englisch = await lauf({ sprache: 'en' })
  assert.ok(englisch.spur.includes('store test-language-key=de'),
    `${DATEI}: the demo language is not stored under LANGUAGE_KEY (${englisch.spur.join(' > ')}) — the app shows the language picker instead (card 0.31).`)
  assert.ok(englisch.spur.includes('switch de') && englisch.i18n.language === 'de',
    `${DATEI}: with an English vocabulary the running vocabulary is not switched to "de" (${englisch.spur.join(' > ')}) — in the bundle the language stays "undecided".`)

  // Awaited: while the language chunk is still loading, the function must not
  // be done — otherwise a failing chunk would go unseen.
  {
    let freigabe
    const i18n = { language: 'en' }
    let fertig = false
    const laeuft = drive(geschnitten.text, {
      LANGUAGE_KEY: 'test-language-key',
      writeLocal: () => true,
      i18n,
      setLanguage: () => new Promise((r) => { freigabe = r }),
    }, { strict: true }).value().then(() => { fertig = true })
    await settle()
    assert.ok(typeof freigabe === 'function' && !fertig,
      `${DATEI}: stelleDemoSpracheUm is done before the language switch is — the switch is not awaited, a failing language chunk would go unseen.`)
    freigabe?.()
    await laeuft
    assert.ok(fertig, `${DATEI}: counter-probe — stelleDemoSpracheUm finishes once the switch is done`)
  }

  const deutsch = await lauf({ sprache: 'de' })
  assert.ok(deutsch.fehler === null && deutsch.spur.length === 1 && deutsch.spur[0] === 'store test-language-key=de',
    `${DATEI}: counter-probe — with a German vocabulary only the key is stored (${deutsch.spur.join(' > ')}).`)

  const nichtAbgelegt = await lauf({ sprache: 'en', abgelegt: false })
  assert.ok(nichtAbgelegt.fehler instanceof Error,
    `${DATEI}: a language that could not be stored does not throw — the demo would start into the language picker (P16).`)
}

console.log('ok — der Demo-Einstieg stellt den Wortschatz um, nach der Trennung')
