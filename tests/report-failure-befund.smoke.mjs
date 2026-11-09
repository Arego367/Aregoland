// Wächter: Eine Deploy-Failure-Meldung nennt die rote Prüfung in einem eigenen
// Feld — und sagt „nicht ablesbar", wo sie keine findet, statt leer zu bleiben.
//
// Anlass (Deckblatt 2329, 24.09.2026): von 59 Deploy-Failure-Meldungen seit dem
// 28.08. trugen 34 keine einzige Fehler-Zeile. Der Body hängte das ENDE der
// Test-Ausgabe an, und das war an der roten Stelle oft schon vorbeigerollt.
// Seitdem liest rote_pruefungen() in .forgejo/scripts/report-failure.py das
// GANZE Protokoll und schreibt die rote Prüfung als Feld ganz oben ins Ticket.
//
// Die Protokolle unten sind AUSZÜGE ECHTER roter Läufe (Forgejo-Task-Nummer
// daneben), gekürzt auf die Zeilen, die das Urteil tragen, plus die grünen
// Zeilen davor, an denen ein Leser falsch abbiegen könnte. Der TAP-Fall ist
// ein echter roter Lauf von `node --test`, den der Test selbst fährt: im Gate
// selbst läuft heute keiner, gelesen werden muss er trotzdem.
//
// Geprüft wird das VERHALTEN des echten Skripts (`--befund <datei>`), nicht
// sein Quelltext — und der Test rechnet keinen Schlüssel nach (A22): er prüft
// Beziehungen (gleich / verschieden / nennt / nennt nicht).
//
// Läuft als:  node tests/report-failure-befund.smoke.mjs

import { spawnSync } from 'child_process';
import { writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SKRIPT = fileURLToPath(new URL('../.forgejo/scripts/report-failure.py', import.meta.url));
const arbeit = mkdtempSync(join(tmpdir(), 'report-befund-'));

/** Der Befund, den das Skript für dieses Protokoll ausgibt. */
function befund(log) {
  const datei = join(arbeit, 'lauf.log');
  writeFileSync(datei, log);
  const r = spawnSync('python3', [SKRIPT, '--befund', datei], { encoding: 'utf8' });
  try {
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } catch {
    return { lesbar: false, pruefungen: [], kaputt: r.stdout + r.stderr };
  }
}
/** Das Feld für den Ticket-Kopf, so wie die Melde-Stelle es schreibt. */
function feld(b) {
  const r = spawnSync('python3', ['-c', [
    'import importlib.util as u, json, sys',
    `s = u.spec_from_file_location("r", ${JSON.stringify(SKRIPT)})`,
    'm = u.module_from_spec(s); s.loader.exec_module(m)',
    'print(m.befund_feld(json.loads(sys.stdin.read())))',
  ].join('\n')], { input: JSON.stringify(b), encoding: 'utf8' });
  return r.stdout.trim();
}
const schluessel = (b) => (b.pruefungen ?? []).map((p) => p.schluessel);

// ── 1. Smoke mit ✗: zwei Halte in einer Datei (Task 14235, Meldung #152) ────
const LIVE_REGION = (ist, deckel, stumm) => [
  '── Phase 1: smoke tests (Node) ─────────────────────────────────────',
  '>>> tests/no-price-claims.smoke.mjs',
  'OK: 27 bestanden, 0 fehlgeschlagen',
  '>>> tests/live-region-guard.smoke.mjs',
  '✓ Eichung: 16 nachgebaute Fälle und 4 Zähl-Fälle, jeder wie erwartet',
  `  ${ist} bedingt eingehängte NoticeBox/StatusCard ohne Ansage darüber (Deckel ${deckel})`,
  `✗ Deckel überschritten: ${ist} bedingt eingehängte NoticeBox/StatusCard ohne Ansage darüber, Deckel ${deckel}.`,
  '     auf der Seite steht? Dann ist er eine Ansage → `LiveRegion` darum (0.1.64), der Deckel bleibt.',
  ...(stumm ? [
    '✗ 1 Ansage(n), die beim Erscheinen stumm bleiben (Card 0.1.13 / 0.1.64):',
    '  src/app/components/settings/FamilyTab.tsx:3467  Bauform A — bedingt eingehängt: (',
  ] : []),
].join('\n');
{
  const b152 = befund(LIVE_REGION(88, 86, true));   // #152
  const b148 = befund(LIVE_REGION(86, 85, false));  // #148
  const b151 = befund(LIVE_REGION(88, 86, false));  // #151
  ok(b152.lesbar === true && b152.phase === 'Phase 1', 'Smoke ✗: lesbar, Phase 1');
  ok(b152.pruefungen.length === 2
    && b152.pruefungen.every((p) => p.pruefung === 'tests/live-region-guard.smoke.mjs'),
    'Smoke ✗: die rote DATEI ist genannt, nicht die davor gelaufene — und beide Halte');
  ok(b152.pruefungen[0].zusicherung.startsWith('Deckel überschritten: 88'),
    `Smoke ✗: die Zusicherung steht im Wortlaut (${b152.pruefungen[0].zusicherung.slice(0, 40)}…)`);
  ok(schluessel(b148)[0] === schluessel(b151)[0] && schluessel(b151)[0] === schluessel(b152)[0],
    '„Deckel 86 … 85" und „88 … 86" haben EINEN Zählschlüssel (#148, #151, #152)');
  ok(schluessel(b152)[1] !== schluessel(b152)[0],
    'ein anderer Halt in derselben Datei hat einen anderen Schlüssel');
  const f = feld(b152);
  ok(f.startsWith('**Red checks:**') && f.includes('tests/live-region-guard.smoke.mjs')
    && f.includes('stumm bleiben'), 'das Feld nennt Datei und beide Zusicherungen');
}

// ── 2. Smoke mit FAIL: (Task 14260, Meldung #153 — damals „nicht ablesbar") ─
{
  const b = befund([
    '── Phase 1: smoke tests (Node) ─────────────────────────────────────',
    '>>> tests/rechts-seiten.smoke.mjs',
    '✓ App-Fassung und statische Seite nennen dieselbe Anschrift',
    '22 ok, 0 fehlgeschlagen',
    'ALLE CHECKS BESTANDEN ✓',
    '>>> tests/bundle-split.smoke.mjs',
    '  FAIL: Diese Bildschirme haengen wieder statisch im Start-Buendel: AccountEndedScreen',
    '',
    'bundle-split: 50 gruen, 1 rot',
  ].join('\n'));
  ok(b.lesbar && b.pruefungen[0]?.pruefung === 'tests/bundle-split.smoke.mjs'
    && /AccountEndedScreen/.test(b.pruefungen[0]?.zusicherung ?? ''),
    'FAIL:-Zeile: Datei und Zusicherung gelesen (Meldung #153 war „nicht ablesbar")');
  ok(!schluessel(b).some((s) => /rechts-seiten/.test(s)),
    'die grüne Datei davor zählt NICHT als rot');
}

// ── 3. node --test (TAP): ein echter roter Lauf, hier gefahren ──────────────
{
  const spec = join(arbeit, 'tap-rot.test.mjs');
  writeFileSync(spec, [
    "import test from 'node:test';",
    "import assert from 'node:assert';",
    "test('bleibt gruen', () => assert.ok(true));",
    "test('die Antwort ist 42', () => assert.strictEqual(41, 42));",
  ].join('\n'));
  const lauf = spawnSync('node', ['--test', '--test-reporter=tap', spec], { encoding: 'utf8' });
  ok(lauf.status !== 0 && /not ok/.test(lauf.stdout), 'der TAP-Lauf ist wirklich rot');
  const b = befund([
    '── Phase 1: smoke tests (Node) ─────────────────────────────────────',
    '>>> tests/tap-rot.test.mjs',
    lauf.stdout,
  ].join('\n'));
  ok(b.lesbar && b.pruefungen.some((p) => p.pruefung === 'tests/tap-rot.test.mjs'
    && /die Antwort ist 42/.test(p.zusicherung ?? '')),
    `TAP: „not ok" nennt den roten Test (${b.pruefungen.map((p) => p.zusicherung).join(' | ').slice(0, 60)})`);
  ok(!b.pruefungen.some((p) => /bleibt gruen/.test(p.zusicherung ?? '')),
    'TAP: der grüne Test daneben zählt nicht');
}

// ── 4. Playwright-Zusammenfassung (Task 10861, Meldung #107) ────────────────
{
  const b = befund([
    '── Phase 2: browser E2E (Playwright) ───────────────────────────────',
    '[167/725] tests/child-audit-entries.spec.ts:133:1 › nennt mich, wenn ich es war',
    '  3) tests/call-edge-cases.spec.ts:162:3 › Verbindungsverlust Edge Cases › destroy raeumt alles auf ',
    '',
    '    Error: page.evaluate: TypeError: Failed to fetch dynamically imported module: http://127.0.0.1:5173/src/app/lib/call-manager.ts',
    '',
    '[729/725] (retries) tests/website-section.spec.ts:574:3 › Webseite-Sektion › das Abgeben nennt ALLE Adressen',
    '  1 failed',
    '    tests/call-edge-cases.spec.ts:162:3 › Verbindungsverlust Edge Cases › destroy raeumt alles auf ─',
    '  2 flaky',
    '    tests/call-e2e.spec.ts:376:3 › Anruf End-to-End (zwei Geräte) › Anrufer legt auf BEVOR angenommen',
    '  722 passed (12.3m)',
  ].join('\n'));
  ok(b.lesbar && b.pruefungen.length === 1
    && b.pruefungen[0].pruefung === 'tests/call-edge-cases.spec.ts:162',
    'Playwright: der rote Test aus der eigenen Zusammenfassung — nicht die wackligen');
  ok(/destroy raeumt alles auf/.test(b.pruefungen[0]?.zusicherung ?? '')
    && /Failed to fetch dynamically imported module/.test(b.pruefungen[0]?.zusicherung ?? ''),
    'Playwright: Testname UND die Fehlerzeile seines Blocks');
  ok(!schluessel(b).some((s) => /website-section/.test(s)),
    'Playwright: der zuletzt gelaufene grüne Test zählt nicht (die 92-mal-Falle)');
}

// ── 5. Playwright, globaler Fehler (Task 14018, Meldung #150 — damals Titel) ─
{
  const b = befund([
    '── Phase 2: browser E2E (Playwright) ───────────────────────────────',
    'SyntaxError: /root/Aregoland/tests/menu-locked-entry.spec.ts: Unexpected token, expected "," (10:9)',
    '',
    '   at menu-locked-entry.spec.ts:10',
    '',
    '── Phase 2 red — did the run measure anything at all? ─────────────',
    '[verdict] The run reports 1 global error(s) — no second attempt.',
    '   → A finding about the app. The gate stays red.',
  ].join('\n'));
  ok(b.lesbar && b.pruefungen[0]?.pruefung === 'tests/menu-locked-entry.spec.ts:10'
    && /Unexpected token/.test(b.pruefungen[0]?.zusicherung ?? ''),
    `globaler Fehler: Datei und Satz, obwohl sie VOR dem zweiten Phase-2-Kopf stehen (${b.pruefungen[0]?.pruefung})`);
}

// ── 6. Phase 0 gesammelt (Task 13401) ───────────────────────────────────────
{
  const b = befund([
    '── Phase 0: static checks (lint + typecheck) ───────────────────────',
    ' EXPORT-EINORDNUNG UNVOLLSTÄNDIG — 1 Lücke',
    "   ↳ Phase 0: 'node signaling-server/account-export-scope-guard.mjs' red (exit 1) — noted, the phase goes on.",
    ' Phase 0 RED — 1 entry/entries, all collected:',
    '   • exit 1 — node signaling-server/account-export-scope-guard.mjs',
  ].join('\n'));
  ok(b.lesbar && b.pruefungen[0]?.pruefung === 'node signaling-server/account-export-scope-guard.mjs'
    && /EXPORT-EINORDNUNG/.test(b.pruefungen[0]?.zusicherung ?? ''),
    'Phase 0: der rote Eintrag mit dem Banner seiner Wache');
}

// ── 7. Nichts ablesbar: das Feld sagt es, statt leer zu bleiben (P14, S10) ──
{
  const b = befund('── Phase 2: browser E2E (Playwright) ────\nFehler A\n   Red in the second attempt too. The gate stays red.');
  ok(b.lesbar === false && b.pruefungen.length === 0, 'ohne Vokabular: nicht lesbar');
  ok(typeof b.grund === 'string' && /Phase 2/.test(b.grund), `der Grund nennt die Phase (${b.grund})`);
  ok(/^nicht ablesbar :: Phase 2$/.test(b.schluessel_nicht_ablesbar ?? ''),
    'auch „nicht ablesbar" hat einen Zählschlüssel — dreimal dasselbe Nichts ist ein Befund über den Leser');
  const f = feld(b);
  ok(f.startsWith('**Red check:** not readable') && /Phase 2/.test(f),
    `das Feld ist nie leer: „${f.slice(0, 60)}…"`);
  const leer = befund('');
  ok(leer.lesbar === false && feld(leer).includes('not readable'), 'ein leeres Protokoll ergibt ebenso „not readable"');
}

// ── 8. Die Marke kann das Ticket nicht zerbrechen ───────────────────────────
{
  const r = spawnSync('python3', ['-c', [
    'import importlib.util as u, json',
    `s = u.spec_from_file_location("r", ${JSON.stringify(SKRIPT)})`,
    'm = u.module_from_spec(s); s.loader.exec_module(m)',
    'b = {"lesbar": True, "phase": "Phase 1", "grund": None, "pruefungen": [{"pruefung": "tests/x.smoke.mjs", "zusicherung": "a --> b <!-- c & d"}]}',
    'print(m.befund_marke(b))',
  ].join('\n')], { encoding: 'utf8' });
  const marke = r.stdout.trim();
  ok(/^<!-- ci-befund: \{.*\} -->$/.test(marke) && marke.indexOf('-->') === marke.length - 3,
    'ein `-->` im Testnamen schließt den Kommentar nicht vorzeitig');
  const json = JSON.parse(marke.replace(/^<!-- ci-befund: /, '').replace(/ -->$/, ''));
  ok(json.pruefungen[0].zusicherung === 'a --> b <!-- c & d' && typeof json.pruefungen[0].schluessel === 'string',
    'die Marke ist gültiges JSON und gibt den Wortlaut unverändert zurück');
}

// ── 9. Die Pruef-Kennung statt des Titels (2459a) ──────────────────────────
// Die englische Fassung der Titel (fd5f652d) teilte jede Zählung in zwei:
// „nicht ablesbar :: Stand von main …" und „… :: The state of main …". Nennt
// die Meldung ihre Kennung (`id`), hängen Schlüssel und Doppel-Sperre an ihr —
// derselbe Melder zählt unter einem Schlüssel, in welcher Sprache sein Titel
// auch steht. Geprüft wird wieder nur die Beziehung, nicht der Wortlaut.
{
  const r = spawnSync('python3', ['-c', [
    'import importlib.util as u, json',
    `s = u.spec_from_file_location("r", ${JSON.stringify(SKRIPT)})`,
    'm = u.module_from_spec(s); s.loader.exec_module(m)',
    'aus = {}',
    'for t in ("[Deploy-Failure] Ausgelieferter Stand ohne grünes Gate", "[Deploy-Failure] Delivered state without a green gate"):',
    '    i = m.pruef_id({"id": "deploy-watchdog/coverage"})',
    '    b = m.rote_pruefungen("irgendein Text ohne rote Zeile", t, i)',
    '    aus[t] = {"marke": m.befund_mit_schluesseln(b, t, i), "kennung": m.kennung_aus_befund(b, t, i),',
    '              "belegt": m.kennung_belegt(t, m.kennung_aus_befund(b, t, i), i)}',
    'aus["ohne"] = m.befund_mit_schluesseln(m.rote_pruefungen("x", "[Deploy-Failure] Ausgelieferter Stand ohne grünes Gate"), "[Deploy-Failure] Ausgelieferter Stand ohne grünes Gate")',
    'aus["falsch"] = m.pruef_id({"id": "Delivered state"})',
    'print(json.dumps(aus))',
  ].join('\n')], { encoding: 'utf8' });
  const a = JSON.parse(r.stdout.trim().split('\n').pop());
  const [de, en] = [a['[Deploy-Failure] Ausgelieferter Stand ohne grünes Gate'], a['[Deploy-Failure] Delivered state without a green gate']];
  ok(de.marke.schluessel_nicht_ablesbar === en.marke.schluessel_nicht_ablesbar,
    'mit Kennung: deutscher und englischer Titel zählen unter EINEM Schlüssel');
  ok(de.marke.id === 'deploy-watchdog/coverage' && en.marke.id === de.marke.id, 'die Marke trägt die Kennung für die Zentrale');
  ok(de.kennung === en.kennung, 'die Doppel-Sperre hängt an der Kennung, nicht am Titel');
  ok(de.belegt === false, 'eine Kennung ist kein Beleg für „dieselbe rote Prüfung" (1644)');
  ok(a.ohne.schluessel_nicht_ablesbar !== de.marke.schluessel_nicht_ablesbar && !('id' in a.ohne),
    'ohne Kennung bleibt es beim Titel wie vorher');
  ok(a.falsch === null, 'ein Titel als `id` wird nicht als Kennung genommen');
}

// ── 10. The deploy job names the assertion of its red step (3533) ─────────
// Three reports under `deploy: Health check dev. + app.` (runs 7244, 8303,
// 11942) had three different, lasting causes — each stood in the run log, none
// in the ticket, and each was closed as a blip. With the line
// `**Red assertion:**` the finding carries it; without it nothing changes.
{
  const kopf = (zeile) => [
    '**Red step:** Health check dev. + app.',
    ...(zeile ? [`**Red assertion:** \`${zeile}\``] : []),
    '',
    'The deploy failed.',
  ].join('\n');
  const k = befund(kopf('Node installer (aregoland.eu/knoten/install) not reachable'));
  const d = befund(kopf('dev.aregoland.eu expected 401 (basic auth gate), got 200'));
  const d2 = befund(kopf('dev.aregoland.eu expected 401 (basic auth gate), got 502'));
  const ohne = befund(kopf(null));
  ok(k.pruefungen[0]?.pruefung === 'deploy: Health check dev. + app.' && k.pruefungen[0]?.zusicherung === 'Node installer (aregoland.eu/knoten/install) not reachable',
    'the red step\'s assertion stands in the finding, without backticks');
  ok(!feld(k).includes('does not say'), 'the field no longer says „the output does not say"');
  ok(schluessel(k)[0] !== schluessel(d)[0], 'two different assertions of one step count apart');
  ok(schluessel(d)[0] === schluessel(d2)[0], 'the same assertion with another number counts together');
  ok(ohne.pruefungen[0]?.zusicherung === null && feld(ohne).includes('does not say'),
    'without the line it stays the step alone');
}

// ── 11. A build log names its red stage (4624) ───────────────────────────
// native-android reported three times (#1583, #1905, #2046) with nothing
// readable: no output in the body, and no gate vocabulary knows Gradle or
// pnpm. `--bau-befund <log> <id>` reads the job's own log and always names a
// stage — a missing log too.
{
  function bau(log) {
    const datei = join(arbeit, 'bau.log');
    if (log === null) return run(join(arbeit, 'fehlt.log'));
    writeFileSync(datei, log);
    return run(datei);
  }
  function run(datei) {
    const r = spawnSync('python3', [SKRIPT, '--bau-befund', datei, 'native-android/failed'], { encoding: 'utf8' });
    try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { pruefungen: [], kaputt: r.stdout + r.stderr }; }
  }
  const kopf = [
    '[native-android] Gradle: /g/bin/gradle | JDK 17 | SDK /sdk',
    '[native-android] web bundle (vite build → dist/)…',
    '✓ built in 21.3s',
  ];
  const gradle = (zeile, ort) => bau([...kopf,
    '[native-android] checkNativeHttpGuard + checkMediaPickerChoice + assembleStoreDebug + assembleDevappDebug…',
    '> Task :app:compileStoreDebugKotlin FAILED',
    `e: file:///home/b/workspace/Aregoland/native/android/app/src/main/App.kt:${zeile}:5 ${ort}`,
    '', 'FAILURE: Build failed with an exception.', '',
    '* What went wrong:',
    "Execution failed for task ':app:compileStoreDebugKotlin'.",
    '> A failure occurred while executing org.jetbrains.kotlin.compilerRunner.GradleCompilerRunnerWithWorkers',
  ].join('\n'));
  const g1 = gradle(12, 'Unresolved reference: foo');
  const g2 = gradle(40, 'Unresolved reference: foo');
  const g3 = gradle(12, 'Type mismatch: inferred type is String');
  ok(g1.lesbar && g1.pruefungen[0]?.pruefung === 'native-android: gradle :app:compileStoreDebugKotlin',
    'a Gradle failure names the stage and the red task');
  ok(/native\/android\/app\/src\/main\/App\.kt:12:5 Unresolved reference: foo/.test(g1.pruefungen[0]?.zusicherung ?? ''),
    'the compiler line is the assertion, without the runner path');
  ok(schluessel(g1)[0] === schluessel(g2)[0], 'the same compile error on another line counts together');
  ok(schluessel(g1)[0] !== schluessel(g3)[0], 'another compile error counts apart');

  const pnpm = bau([...kopf.slice(0, 2), ' ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile"'].join('\n'));
  ok(pnpm.pruefungen[0]?.pruefung === 'native-android: web bundle' && /^ERR_PNPM_OUTDATED_LOCKFILE/.test(pnpm.pruefungen[0]?.zusicherung ?? ''),
    'a pnpm failure names the web bundle stage');

  const upload = bau([...kopf,
    '[native-android] built aregoland-kotlin-test-abc.apk (30M, sha256 x)',
    '[native-android] upload try 1 of aregoland-kotlin-test-abc.apk: HTTP 500, answer: {}',
    '[native-android] ERROR: upload of aregoland-kotlin-test-abc.apk failed',
  ].join('\n'));
  ok(upload.pruefungen[0]?.pruefung === 'native-android: publish' && upload.pruefungen[0]?.zusicherung === 'upload of aregoland-kotlin-test-abc.apk failed',
    "the script's own ERROR line names the publish stage");

  const zeit = bau([...kopf, '[build-timeout] the Kotlin shell build ran over 1800s and was aborted'].join('\n'));
  ok(zeit.pruefungen[0]?.pruefung === 'native-android: time limit', 'a time-out names the time limit');

  const fremd = bau([...kopf, 'something nobody knows'].join('\n'));
  ok(fremd.lesbar && /last line: something nobody knows/.test(fremd.pruefungen[0]?.zusicherung ?? ''),
    'an unknown end still names where it stopped and its last line');

  const fehlt = bau(null);
  ok(fehlt.lesbar && fehlt.pruefungen[0]?.pruefung === 'native-android: no output',
    'a missing log is a reason of its own, never „not readable"');
  ok(!feld(g1).includes('not readable') && !feld(fehlt).includes('not readable'),
    'the field never says „not readable" for a build log');
}

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot`);
  process.exit(1);
}
console.log('\nAlle Prüfungen bestanden');
