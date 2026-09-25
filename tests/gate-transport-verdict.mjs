#!/usr/bin/env node
/**
 * Deckblatt 1613 (Fehler #107) — Urteil ueber einen roten Playwright-Bericht:
 * hat das Gate den Code GEMESSEN, oder ist der Dev-Server nicht ans Telefon
 * gegangen? Seit 1792 mit einer dritten Antwort: oder ging der Maschine der
 * Platz aus?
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
 * ── DER DRITTE AUSGANG: KEIN URTEIL (Deckblatt 1792) ────────────────────────
 *
 * ANLASS, gemessen am 08.09.2026 (Forgejo-Aufgabe 11675, Commit df96b4bd,
 * 08:44:32–09:10:53 UTC, rot): Waehrend Phase 2 lief auf dem Bau-Server `/`
 * (`/dev/sda1`, 38 G) von 09:03:21 bis 09:07:49 auf 100 %. Drei unabhaengige
 * Quellen sagen dasselbe — Playwright im Gate-Protokoll (157mal
 * `browserType.launch: ENOSPC: no space left on device, mkdtemp
 * '/tmp/playwright-artifacts-...'`, erster Treffer 09:03:23), `rsyslogd` im
 * Journal des Bau-Servers (133388mal `No space left on device`, 09:03:21 bis
 * 09:07:49) und das Server-Dashboard von AL. Ergebnis: 66 failed, 1 flaky,
 * 744 passed; die erste Fehlermeldung faellt zwei Sekunden nach dem ersten
 * ENOSPC.
 *
 * Das Urteil kannte damals nur EINEN Marker und schrieb darum:
 *   [urteil] reminder-plan-local.spec.ts:253 ... ist ohne Transport-Aussetzer
 *            rot - kein zweiter Anlauf.   -> Befund ueber die App.
 * An der App war nichts. Der Test, an dem sich das festmachte, hatte in seinen
 * drei Versuchen nacheinander `browser.newContext: ... has been closed` und
 * zweimal `browserType.launch: ENOSPC`. Dass daraus keine Developer-Aufgabe
 * wurde, war Zufall (der Commit war ueberholt).
 *
 * WARUM DER PLATZ DIE ZUSICHERUNG SCHLAEGT und nicht umgekehrt: Chromium legt
 * sein Profil unter /tmp an — IndexedDB, localStorage, Traces, alles. Ist das
 * Dateisystem voll, scheitern Schreibvorgaenge INNERHALB des Browsers, und das
 * sieht Wort fuer Wort aus wie ein App-Fehler: `expect(...)` bekommt nicht, was
 * es erwartet. Eine gerissene Zusicherung sagt in diesem Zustand nichts mehr
 * ueber unseren Code. Darum steht die Platz-Frage VOR allen anderen.
 *
 * UND WARUM DAS TROTZDEM KEINE AUSREDE IST, hinter der Befunde verschwinden:
 * ROT BLEIBT ROT. Dieser Ausgang rettet nichts und wiederholt nichts — er
 * aendert nur, WORUEBER das Gate eine Aussage macht. Der Deploy ist genauso
 * gestoppt wie vorher; was sich aendert, ist, dass niemand mehr in einer Spec
 * nach einem Fehler sucht, den es nicht gibt (P14: ein „geht nicht" nennt
 * seinen Grund und sagt, wer ihn aufloesen kann). „Kein Urteil" ist weder
 * Befund noch Entwarnung und faellt darum ausdruecklich in KEINEN der beiden
 * anderen Ausgaenge.
 *
 * ZWEI QUELLEN, weil jede fuer sich eine Luecke hat:
 *   1. Der BERICHT — steht ein Platz-Marker in irgendeiner Fehlermeldung. Das
 *      traegt auch dann, wenn der Abtaster gar nicht lief.
 *   2. Die MESSUNG von tests/gate-space-sampler.sh — das Minimum des freien
 *      Platzes waehrend Phase 2. Die traegt auch dann, wenn der volle Platz
 *      sich nur als Timeout zeigt und ENOSPC nirgends im Klartext steht.
 * Fehlt oder klemmt die Messung, stuetzt sich das Urteil auf den Bericht allein
 * und SAGT das. Ein nicht lesbarer Merker wird nicht zu „kein Urteil" — sonst
 * waere eine kaputte Datei genau die Ausrede, die es hier nicht geben soll.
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
 * ── THE FOURTH EXIT: THE RUN NEVER STARTED (cover sheet 1621) ────────────────
 *
 * OCCASION error #108: `globalSetup` (tests/assert-own-dev-server.ts) aborted
 * because a FOREIGN dev server answered on the port. Not a single test ran;
 * Playwright wrote it into the report as a global error. The verdict rightly
 * said "no second attempt" — and the gate turned that into "a finding about the
 * app". Whoever picked it up searched the application code first; the cause lay
 * in the workbench (a folder next to the work held the port).
 *
 * A global error next to which NO test has even one attempt is no finding about
 * the flows — nothing was measured. Nor does it clear the commit: a spec that
 * does not load, or a broken configuration, ends the same way. So this exit
 * only says THAT nothing ran and repeats the message — which names the cause in
 * plain words. RED STAYS RED, as with the space exit: only what the gate talks
 * about changes. "Never started" holds only when the report AND Playwright's
 * own count both say so; otherwise it stays at exit 1.
 *
 * Aufruf:  node tests/gate-transport-verdict.mjs <bericht.json> [platz-merker]
 * Ausgang: 0 = nichts gemessen, zweiter Anlauf lohnt
 *          1 = Befund ueber die App (oder Zweifel) — kein zweiter Anlauf
 *          2 = kein Urteil: der Maschine ging der Platz aus
 *          3 = no verdict: the run never started (global error, not a
 *              single test ran)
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
/**
 * Ein volles Dateisystem — in den drei Gestalten, in denen es bei uns auftritt.
 * Alle drei sind aus echten Protokollen abgeschrieben, nicht ausgedacht:
 *   · `ENOSPC` / `no space left on device` — Node und Playwright, Lauf 11675
 *     (`browserType.launch: ENOSPC: no space left on device, mkdtemp ...`).
 *   · `database or disk is full` — better-sqlite3, so gesehen bei 1461. Das ist
 *     die Gestalt aus Phase 1b; sie steht hier mit, weil derselbe Zustand
 *     dieselbe Antwort verdient, egal welche Bibliothek ihn zuerst meldet.
 * Verglichen wird kleingeschrieben, damit auch `No space left on device`
 * (Grossschreibung am Satzanfang, so im Journal des Bau-Servers) trifft.
 */
const PLATZ_MARKER = ['enospc', 'no space left on device', 'database or disk is full'];

const RESCUE = 0;
const NO_RESCUE = 1;
const KEIN_URTEIL_PLATZ = 2;
const KEIN_URTEIL_START = 3;

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
/** Lines per global message — enough for both paths from #108. */
const HOECHSTENS_ZEILEN = 16;

/**
 * Ab wann „der Platz ging aus". GEMESSEN, nicht geschaetzt:
 * tests/tmp-space-guard.sh fordert vor dem Lauf 2500 MB frei, und ein
 * vollstaendiger Gate-Lauf braucht in der Spitze 1332 MB (1342 Messpunkte ueber
 * 45 min, Deckblatt 1481). Das Minimum eines GESUNDEN Laufs liegt damit bei
 * mindestens 1168 MB. In der echten Stoerung (11675) waren es 0.
 *
 * 300 MB liegen zwischen beiden und nah an der Null. Die Richtung ist Absicht:
 * ein zu HOHER Wert waere hier der Schaden — er machte aus einem echten
 * App-Befund ein „kein Urteil", und genau das soll dieser Ausgang nicht werden.
 * Ein zu niedriger Wert kostet dagegen nichts, was der Bericht-Weg nicht
 * auffinge. Wer die Schwelle der Wache aendert, rechnet hier nach.
 */
const PLATZ_SCHWELLE_MB = Number(process.env.GATE_PLATZ_MIN_MB ?? 300);

const mb = (kb) => Math.round(Number(kb) / 1024);

/** Der Platz-Marker, der in diesem Text steht — oder null. */
function platzMarkerIn(text) {
  const klein = String(text).toLowerCase();
  return PLATZ_MARKER.find((m) => klein.includes(m)) ?? null;
}

/**
 * Den Merker von tests/gate-space-sampler.sh lesen.
 *
 * Er fehlt legitim (Lauf ohne Abtaster, Aufruf von Hand, aelterer Stand) — das
 * ist kein Fehler und darf nie zu „kein Urteil" werden. Zurueck kommt darum
 * immer ein Zustand mit Begruendung, nie eine Ausnahme.
 */
function lesePlatzMerker(pfad) {
  if (!pfad) return { gemessen: false, grund: 'no marker file given' };
  let text;
  try {
    text = readFileSync(pfad, 'utf-8');
  } catch (err) {
    return { gemessen: false, grund: `not readable (${String(err.code ?? err)})` };
  }
  const feld = (name) => {
    const treffer = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
    return treffer ? treffer[1].trim() : '';
  };
  const minKb = Number(feld('min_kb'));
  const proben = Number(feld('proben'));
  if (!Number.isFinite(minKb) || feld('min_kb') === '' || !(proben > 0)) {
    return { gemessen: false, grund: `marker file without a usable measurement (proben=${feld('proben') || '?'}, min_kb=${feld('min_kb') || '?'})` };
  }
  return {
    gemessen: true,
    minKb,
    minZeit: feld('min_zeit'),
    verzeichnis: feld('verzeichnis') || '?',
    proben,
    lesefehler: feld('lesefehler'),
    schreibfehler: feld('schreibfehler'),
    unterSchwelle: mb(minKb) < PLATZ_SCHWELLE_MB,
  };
}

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

/**
 * JEDE Fehlermeldung des Berichts — auch die von Tests, die spaeter gruen
 * wurden. Absicht: ein voller Platz trifft die ganze Maschine, nicht einen
 * Test. Zeigt er sich nur an einem Nachbarn, der im zweiten Versuch durchkam,
 * ist er trotzdem passiert (im Lauf 11675 stand neben 66 roten Tests ein
 * flaky). Gelesen werden nur `message`-Felder und keine Titel — sonst wuerde
 * ein Test, der „no space left on device" im NAMEN traegt, das Urteil kippen.
 */
function collectAllErrorMessages(suite, out) {
  for (const child of suite.suites ?? []) collectAllErrorMessages(child, out);
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      for (const result of test.results ?? []) {
        for (const e of result.errors ?? []) if (e?.message) out.push(e.message);
      }
    }
  }
}

/** How many attempts the report knows at all — 0 means: nothing ran. */
function countAttempts(suite) {
  let n = 0;
  for (const child of suite.suites ?? []) n += countAttempts(child);
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) n += (test.results ?? []).length;
  }
  return n;
}

/**
 * A global message as it should stand in the log: colours stripped, no stack,
 * every line behind a prefix. The prefix is deliberate — the reporting site
 * (the finding reader under .forgejo/scripts/) reads lines that begin with
 * `Error:` or `at <file>:<line>` as Playwright's own output.
 */
function printGlobalError(message) {
  const zeilen = String(message).replace(ANSI_RE, '').replace(/\r/g, '').split('\n');
  const bisStapel = zeilen.findIndex((z) => /^\s+at \S/.test(z));
  const text = (bisStapel >= 0 ? zeilen.slice(0, bisStapel) : zeilen).slice(0, HOECHSTENS_ZEILEN);
  for (const z of text) console.log(`[verdict]   │ ${z}`);
}

function platzUrteil(platz, belegBericht) {
  console.log('[verdict] NO VERDICT ABOUT THE APP — the machine ran out of space.');
  if (belegBericht) console.log(`[verdict]   Evidence (report): ${belegBericht}`);
  if (platz.gemessen && platz.unterSchwelle) {
    console.log(
      `[verdict]   Evidence (measurement): free space in ${platz.verzeichnis} fell during phase 2 to ` +
        `${mb(platz.minKb)} MB${platz.minZeit ? ` (${platz.minZeit})` : ''}, ` +
        `floor ${PLATZ_SCHWELLE_MB} MB, ${platz.proben} samples.`,
    );
  }
  console.log('[verdict]   This run measured NOTHING about the app — it confirms no finding');
  console.log('[verdict]   and clears none. Do not search in the spec or in the application');
  console.log('[verdict]   code; this commit is not to blame.');
  console.log('[verdict]   THE GATE STAYS RED. Only a human or an agent with SSH on the build');
  console.log('[verdict]   server can resolve it: look who takes the space, clean up,');
  console.log('[verdict]   then trigger the run again. (Occasion 1792, Forgejo task 11675.)');
  return KEIN_URTEIL_PLATZ;
}

function main() {
  const pfad = process.argv[2];
  const platzPfad = process.argv[3] ?? process.env.GATE_PLATZ_DATEI ?? '';
  const platz = lesePlatzMerker(platzPfad);

  // ZUERST der Platz, und zwar unabhaengig vom Bericht: war das Dateisystem
  // voll, ist ueber den Bericht nichts mehr auszusagen — auch nicht ueber einen
  // kaputten. (Begruendung im Kopf: Chromiums Profil liegt unter /tmp.)
  if (platz.gemessen && platz.unterSchwelle) return platzUrteil(platz, null);
  if (!platz.gemessen) {
    console.log(`[verdict] No space measurement (${platz.grund}) — the verdict rests on the report alone.`);
  }

  if (!pfad) {
    console.log('[verdict] No report given — no second attempt.');
    return NO_RESCUE;
  }

  let bericht;
  try {
    bericht = JSON.parse(readFileSync(pfad, 'utf-8'));
  } catch (err) {
    console.log(`[verdict] Report not readable (${String(err)}) — no second attempt.`);
    return NO_RESCUE;
  }

  // Die zweite Quelle: steht ENOSPC im Bericht? Das traegt auch ohne Abtaster
  // und ist der Weg, auf dem der Fall 11675 haette auffallen muessen.
  const alleMeldungen = [];
  for (const suite of bericht.suites ?? []) collectAllErrorMessages(suite, alleMeldungen);
  for (const e of bericht.errors ?? []) if (e?.message) alleMeldungen.push(e.message);
  const mitPlatz = alleMeldungen.filter((m) => platzMarkerIn(m));
  if (mitPlatz.length > 0) {
    const marker = platzMarkerIn(mitPlatz[0]);
    return platzUrteil(
      platz,
      `${mitPlatz.length} of ${alleMeldungen.length} error messages carry „${marker}"`,
    );
  }

  if (platz.gemessen) {
    console.log(
      `[verdict] Space during phase 2: at least ${mb(platz.minKb)} MB free in ${platz.verzeichnis} ` +
        `(${platz.proben} samples, floor ${PLATZ_SCHWELLE_MB} MB) — no shortage.`,
    );
  }

  // Ein globaler Fehler ist nie ein Transport-Aussetzer eines einzelnen Tests
  // (kaputte Konfiguration, gestorbener Arbeiter, Dev-Server gar nicht erst
  // hochgekommen). Da hilft kein zweiter Anlauf, und das Urteil hier waere eine
  // Aussage ueber etwas, das es gar nicht angeschaut hat.
  const globale = bericht.errors ?? [];
  if (globale.length > 0) {
    let versuche = 0;
    for (const suite of bericht.suites ?? []) versuche += countAttempts(suite);
    const st = bericht.stats ?? {};
    const gezaehlt = ['expected', 'unexpected', 'flaky'].map((k) => st[k]);
    const nichtsGelaufen =
      versuche === 0 && gezaehlt.every((z) => typeof z === 'number') && gezaehlt.every((z) => z === 0);
    if (nichtsGelaufen) {
      console.log('[verdict] PHASE 2 NEVER STARTED — not a single test ran.');
      console.log(`[verdict]   Playwright reports ${globale.length} global error(s) before the first test started:`);
    } else {
      console.log(`[verdict] The run reports ${globale.length} global error(s) — no second attempt.`);
    }
    for (const e of globale.slice(0, 3)) printGlobalError(e?.message ?? '(no message)');
    if (!nichtsGelaufen) return NO_RESCUE;
    console.log('[verdict]   This run says NOTHING about the core flows — it confirms no finding');
    console.log('[verdict]   and clears none. The cause stands in the message above: usually');
    console.log('[verdict]   the workbench (a foreign dev server on the port, configuration),');
    console.log('[verdict]   more rarely a spec that does not load. THE GATE STAYS RED.');
    return KEIN_URTEIL_START;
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
      `[verdict] The report names ${gemeldet} red tests, ${rote.length} were found — ` +
        'the reader does not fit the report, no second attempt.',
    );
    return NO_RESCUE;
  }

  if (rote.length === 0) {
    console.log('[verdict] No red test in the report — no second attempt.');
    return NO_RESCUE;
  }

  for (const test of rote) {
    const mitZusicherung = test.attempts.find((a) => a.includes(ASSERTION_MARKER));
    if (mitZusicherung) {
      console.log(`[verdict] ${test.title} breaks a real assertion — no second attempt.`);
      return NO_RESCUE;
    }
    if (!test.attempts.some((a) => a.includes(TRANSPORT_MARKER))) {
      console.log(`[verdict] ${test.title} is red without a transport drop — no second attempt.`);
      return NO_RESCUE;
    }
  }

  console.log(
    `[verdict] None of the ${rote.length} red tests reached its module ` +
      `("${TRANSPORT_MARKER}") — the run never measured them.`,
  );
  for (const test of rote) console.log(`[verdict]   · ${test.title}`);
  return RESCUE;
}

process.exit(main());
