#!/usr/bin/env node
/**
 * Deckblatt 1613 (Fehler #107) — Urteil ueber einen roten Playwright-Bericht:
 * hat das Gate den Code GEMESSEN, oder ist der Dev-Server nicht ans Telefon
 * gegangen?
 *
 * ANLASS, gemessen im Lauf 10861 (02.09.2026, Commit 2579f7fd):
 *   22:53:01  call-edge-cases.spec.ts:162 „destroy raeumt alles auf"  Versuch 1
 *   22:53:04  derselbe Test, Versuch 2
 *   22:53:07  derselbe Test, Versuch 3
 * Alle drei mit derselben Meldung:
 *   TypeError: Failed to fetch dynamically imported module:
 *   http://127.0.0.1:5173/src/app/lib/call-manager.ts
 * Im GLEICHEN Sieben-Sekunden-Fenster fielen auf dem zweiten Arbeiter
 * call-e2e.spec.ts:376 und :383 mit exakt derselben Meldung um (sie kamen als
 * „flaky" durch, weil ihr spaeterer Versuch ausserhalb des Fensters lag). EIN
 * Ereignis, drei Opfer, Deploy fuer alle gestoppt — und an der App war nichts:
 * dieselbe Datei lud Sekunden vorher (Tests [121]-[123]) und Sekunden danach
 * ([169], [171]) anstandslos, und niemand hat zwischen dem roten Commit und der
 * Spitze call-manager.ts oder die Spec angefasst.
 *
 * WARUM PLAYWRIGHTS EIGENE WIEDERHOLUNGEN DAS NICHT FANGEN: sie laufen SOFORT.
 * Das ganze Versuchs-Budget (1 + 2 Retries) war nach sieben Sekunden verbraucht
 * — und genau so lange dauerte die Stoerung. Mehr Versuche helfen dagegen
 * nicht, ANDERER ABSTAND hilft. Das ist der einzige Zweck dieses Urteils: dem
 * Gate zu sagen, wann ein zeitlich getrennter zweiter Anlauf etwas Neues
 * erfahren kann und wann nicht.
 *
 * DIE ZEILE, DIE HIER ZAEHLT: „Failed to fetch dynamically imported module"
 * heisst, dass das Modul NIE geladen wurde. Damit ist ueber die App nichts
 * ausgesagt — keine Zusicherung ist gebrochen, keine ist gehalten, es wurde
 * schlicht nichts gemessen. Ein Bericht, in dem JEDER rote Test so aussieht,
 * ist kein Befund ueber unseren Code.
 *
 * UND DIE ZEILE, DIE DAGEGEN HAELT: sobald irgendein Versuch irgendeines roten
 * Tests eine ECHTE Zusicherung reissen laesst (`expect(`), ist das ein Befund —
 * dann wird hier nichts gerettet, egal was daneben steht. Ein Deploy-Gate, das
 * eine gerissene Zusicherung wegwiederholt, waere wertlos.
 *
 * WAS DAS NICHT IST: ein vierter Versuch fuer alles. Ein Test, der schlicht
 * langsam oder wackelig ist (Timeout an einem Locator, Zeit-Schwelle knapp),
 * traegt die Transport-Zeile in KEINEM Versuch und wird hier nicht gerettet —
 * er bleibt rot, wie bisher. Gerettet wird nur der Fall, in dem der Bericht
 * selbst sagt, dass er nichts gemessen hat.
 *
 * FAIL-CLOSED: jeder Zweifel — kaputter Bericht, ein globaler Fehler im Lauf,
 * eine Zahl, die nicht aufgeht — endet mit „nicht retten" (P16: im Zweifel
 * bleibt der sichere Zustand stehen, und der sichere Zustand des Gates ist rot).
 *
 * Aufruf:  node tests/gate-transport-verdict.mjs <bericht.json>
 * Ausgang: 0 = nichts gemessen, zweiter Anlauf lohnt · 1 = alles andere
 */

import { readFileSync } from 'node:fs';

/** Der Lauf hat das Modul nie bekommen — ueber die App sagt er nichts. */
const TRANSPORT_MARKER = 'Failed to fetch dynamically imported module';
/**
 * Eine gerissene Zusicherung. Die wird nie wegwiederholt.
 *
 * Playwright faerbt seine Meldung ein, aber NICHT innerhalb des Markers —
 * nachgemessen an einem echten Bericht steht dort
 * `Error: \x1b[2mexpect(\x1b[22m\x1b[31mreceived…`, also `expect(` am Stueck.
 * Darum wird hier nichts entfaerbt: eine Schicht, die nichts traegt, laesst sich
 * auch nicht pruefen. Fall B des Selbsttests fuehrt die echten Steuerzeichen
 * mit, damit diese Annahme auffliegt, falls Playwright sie je aendert.
 */
const ASSERTION_MARKER = 'expect(';

const RESCUE = 0;
const NO_RESCUE = 1;

/** Alle Tests einsammeln, die nach ALLEN Versuchen rot geblieben sind. */
function collectFailedTests(suite, out) {
  for (const child of suite.suites ?? []) collectFailedTests(child, out);
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      if (test.status !== 'unexpected') continue;
      const attempts = (test.results ?? []).map((result) =>
        (result.errors ?? []).map((e) => e.message ?? '').join('\n'),
      );
      out.push({ title: `${spec.file ?? '?'}:${spec.line ?? '?'} › ${spec.title ?? '?'}`, attempts });
    }
  }
}

function main() {
  const pfad = process.argv[2];
  if (!pfad) {
    console.log('[urteil] Kein Bericht angegeben — kein zweiter Anlauf.');
    return NO_RESCUE;
  }

  let bericht;
  try {
    bericht = JSON.parse(readFileSync(pfad, 'utf-8'));
  } catch (err) {
    console.log(`[urteil] Bericht nicht lesbar (${String(err)}) — kein zweiter Anlauf.`);
    return NO_RESCUE;
  }

  // Ein globaler Fehler ist nie ein Transport-Aussetzer eines einzelnen Tests
  // (kaputte Konfiguration, gestorbener Arbeiter, Dev-Server gar nicht erst
  // hochgekommen). Da hilft kein zweiter Anlauf, und das Urteil hier waere eine
  // Aussage ueber etwas, das es gar nicht angeschaut hat.
  if ((bericht.errors ?? []).length > 0) {
    console.log(`[urteil] Der Lauf meldet ${bericht.errors.length} globale(n) Fehler — kein zweiter Anlauf.`);
    return NO_RESCUE;
  }

  const rote = [];
  for (const suite of bericht.suites ?? []) collectFailedTests(suite, rote);

  // GEGENPROBE gegen einen blinden Leser: Playwright zaehlt selbst mit. Findet
  // dieser Leser eine andere Zahl, passt er nicht mehr zum Bericht — dann ist
  // sein „alle sind Transport-Aussetzer" wertlos, weil er womoeglich gar nichts
  // gefunden hat. Ohne diese Zeile waere ein leeres Ergebnis von einem
  // eindeutigen Ergebnis nicht zu unterscheiden.
  const gemeldet = bericht.stats?.unexpected;
  if (typeof gemeldet !== 'number' || gemeldet !== rote.length) {
    console.log(
      `[urteil] Bericht meldet ${gemeldet} rote Tests, gefunden wurden ${rote.length} — ` +
        'der Leser passt nicht zum Bericht, kein zweiter Anlauf.',
    );
    return NO_RESCUE;
  }

  if (rote.length === 0) {
    console.log('[urteil] Kein roter Test im Bericht — kein zweiter Anlauf.');
    return NO_RESCUE;
  }

  for (const test of rote) {
    const mitZusicherung = test.attempts.find((a) => a.includes(ASSERTION_MARKER));
    if (mitZusicherung) {
      console.log(`[urteil] ${test.title} reisst eine echte Zusicherung — kein zweiter Anlauf.`);
      return NO_RESCUE;
    }
    if (!test.attempts.some((a) => a.includes(TRANSPORT_MARKER))) {
      console.log(`[urteil] ${test.title} ist ohne Transport-Aussetzer rot — kein zweiter Anlauf.`);
      return NO_RESCUE;
    }
  }

  console.log(
    `[urteil] Alle ${rote.length} roten Tests kamen nicht an ihr Modul heran ` +
      `("${TRANSPORT_MARKER}") — der Lauf hat sie nie gemessen.`,
  );
  for (const test of rote) console.log(`[urteil]   · ${test.title}`);
  return RESCUE;
}

process.exit(main());
