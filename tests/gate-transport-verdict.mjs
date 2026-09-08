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
 * Aufruf:  node tests/gate-transport-verdict.mjs <bericht.json> [platz-merker]
 * Ausgang: 0 = nichts gemessen, zweiter Anlauf lohnt
 *          1 = Befund ueber die App (oder Zweifel) — kein zweiter Anlauf
 *          2 = kein Urteil: der Maschine ging der Platz aus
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
  if (!pfad) return { gemessen: false, grund: 'kein Merker angegeben' };
  let text;
  try {
    text = readFileSync(pfad, 'utf-8');
  } catch (err) {
    return { gemessen: false, grund: `nicht lesbar (${String(err.code ?? err)})` };
  }
  const feld = (name) => {
    const treffer = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
    return treffer ? treffer[1].trim() : '';
  };
  const minKb = Number(feld('min_kb'));
  const proben = Number(feld('proben'));
  if (!Number.isFinite(minKb) || feld('min_kb') === '' || !(proben > 0)) {
    return { gemessen: false, grund: `Merker ohne brauchbare Messung (proben=${feld('proben') || '?'}, min_kb=${feld('min_kb') || '?'})` };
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

function platzUrteil(platz, belegBericht) {
  console.log('[urteil] KEIN URTEIL UEBER DIE APP — der Maschine ging der Platz aus.');
  if (belegBericht) console.log(`[urteil]   Beleg (Bericht): ${belegBericht}`);
  if (platz.gemessen && platz.unterSchwelle) {
    console.log(
      `[urteil]   Beleg (Messung): freier Platz in ${platz.verzeichnis} fiel waehrend Phase 2 auf ` +
        `${mb(platz.minKb)} MB${platz.minZeit ? ` (${platz.minZeit})` : ''}, ` +
        `Untergrenze ${PLATZ_SCHWELLE_MB} MB, ${platz.proben} Proben.`,
    );
  }
  console.log('[urteil]   Dieser Lauf hat ueber die App NICHTS gemessen — er bestaetigt keinen');
  console.log('[urteil]   Befund und entlastet keinen. Suche nicht in der Spec und nicht im');
  console.log('[urteil]   Anwendungs-Code; dieser Commit ist nicht schuld.');
  console.log('[urteil]   DAS GATE BLEIBT ROT. Aufloesen kann das nur ein Mensch oder Agent mit');
  console.log('[urteil]   SSH auf dem Bau-Server: nachsehen, wer den Platz belegt, aufraeumen,');
  console.log('[urteil]   dann den Lauf neu anstossen. (Anlass 1792, Forgejo-Aufgabe 11675.)');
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
    console.log(`[urteil] Platz-Messung liegt nicht vor (${platz.grund}) — das Urteil stuetzt sich nur auf den Bericht.`);
  }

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
      `${mitPlatz.length} von ${alleMeldungen.length} Fehlermeldungen tragen „${marker}"`,
    );
  }

  if (platz.gemessen) {
    console.log(
      `[urteil] Platz waehrend Phase 2: mindestens ${mb(platz.minKb)} MB frei in ${platz.verzeichnis} ` +
        `(${platz.proben} Proben, Untergrenze ${PLATZ_SCHWELLE_MB} MB) — kein Engpass.`,
    );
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
