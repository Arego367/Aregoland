// Wächter: Die Melde-Stelle der CI-Läufe macht KEINE Aufgabe für einen
// überholten Stand auf — und schweigt umgekehrt nie, wenn sie sich nicht sicher
// ist.
//
// Anlass (Deckblatt 1119, 12.08.2026): Das Kern-Ablauf-Gate läuft serialisiert,
// ~12 Minuten pro Lauf. Bei mehreren Pushes hintereinander staut sich die
// Schlange, und ein Lauf kommt erst ins Ziel, wenn sein Commit auf `main` schon
// überholt ist. Genau so machte der Lauf des alten Commits `c5e6a8a4` das
// Ticket #77 für einen Fehler auf, den der Fix davor längst behoben hatte: die
// Doppel-Sperre griff nicht, weil sie nur OFFENE Issues sieht und der Fix das
// passende gerade geschlossen hatte. Das Aufklären kostete einen CEO-Platz.
//
// Die Gegenrichtung ist die wichtigere Hälfte und steht darum in der Mehrzahl
// der Fälle unten: Ein echter Fehler darf NICHT verschwinden, nur weil `main`
// weitergelaufen ist. Geschwiegen wird ausschließlich, wenn belegt ist, dass
// für die Spitze bereits ein eigener Lauf desselben Workflows existiert, der
// noch melden kann. Jede Unsicherheit — API weg, Antwort unlesbar, Lauf
// abgebrochen, fremder Workflow — muss zur Meldung führen.
//
// Geprüft wird das VERHALTEN, nicht der Quelltext: das echte Skript läuft gegen
// einen gestellten Forgejo-Server, und der Test schaut nach, was gepostet wurde.
//
// Läuft als:  node tests/report-failure-outdated.smoke.mjs

import { createServer } from 'http';
import { spawn } from 'child_process';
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
const TITEL = '[Deploy-Failure] Kern-Ablauf-Gate rot — Deploy gestoppt';
const GEPRUEFT = 'c5e6a8a4c5e6a8a4c5e6a8a4c5e6a8a4c5e6a8a4';  // der Commit dieses Laufs
const SPITZE   = '0fdefc3e0fdefc3e0fdefc3e0fdefc3e0fdefc3e';  // main steht schon hier

const arbeit = mkdtempSync(join(tmpdir(), 'report-failure-'));
const payload = join(arbeit, 'issue.json');
/** Den Umschlag schreiben, den das Skript gleich liest. */
function schreibePayload(inhalt = {}) {
  writeFileSync(payload, JSON.stringify({ title: TITEL, body: 'Testlauf', ...inhalt }));
}
schreibePayload();

// ── Gestellter Forgejo-Server ───────────────────────────────────────────────
// `fall` beschreibt pro Prüfung, was die API antwortet; `mitschrift` sammelt,
// was das Skript geschrieben hat.
let fall = {};
let mitschrift = { issues: [], kommentare: [], pfade: [] };

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pfad = url.pathname;
  mitschrift.pfade.push(`${req.method} ${pfad}`);
  const ohneToken = !req.headers.authorization;
  const sende = (code, leib) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(typeof leib === 'string' ? leib : JSON.stringify(leib));
  };

  if (req.method === 'GET' && pfad.endsWith('/branches/main')) {
    if (fall.branchStatus && !(fall.tokenNurAnonym && ohneToken)) {
      return sende(fall.branchStatus, { message: 'nein' });
    }
    if (fall.branchMuell) return sende(200, 'kein json {');
    return sende(200, { name: 'main', commit: { id: fall.spitze ?? SPITZE } });
  }

  if (req.method === 'GET' && pfad.endsWith('/actions/runs')) {
    if (fall.runsMuell) return sende(200, 'auch kein json {');
    if (fall.runsForm) return sende(200, fall.runsForm);
    // Der echte Server filtert nach head_sha. `runsRoh` stellt einen Server,
    // der den Parameter NICHT kennt und die ganze Liste ausschüttet.
    const alle = fall.runs ?? [];
    const sha = url.searchParams.get('head_sha');
    const treffer = fall.runsRoh ? alle : alle.filter((r) => r.commit_sha === sha);
    return sende(200, { total_count: treffer.length, workflow_runs: treffer });
  }

  if (req.method === 'GET' && pfad.endsWith('/issues')) {
    const seite = Number(url.searchParams.get('page') || '1');
    return sende(200, seite === 1 ? (fall.offeneIssues ?? []) : []);
  }

  let leib = '';
  req.on('data', (b) => { leib += b; });
  req.on('end', () => {
    const daten = leib ? JSON.parse(leib) : {};
    if (req.method === 'POST' && pfad.endsWith('/comments')) {
      mitschrift.kommentare.push({ pfad, body: daten.body });
      return sende(201, { id: 1 });
    }
    if (req.method === 'POST' && pfad.endsWith('/issues')) {
      mitschrift.issues.push(daten);
      return sende(201, { number: 99 });
    }
    return sende(404, { message: 'unbekannt' });
  });
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;   // Port 0: das Betriebssystem sucht einen
const REPO_API = `http://127.0.0.1:${port}/api/v1/repos/o/r/issues`;

/** Einen Lauf des Skripts fahren und zurückgeben, was dabei gepostet wurde.
 *
 * Bewusst asynchron: `spawnSync` würde die Ereignis-Schleife blockieren, und
 * der gestellte Server im selben Prozess käme nie dazu, dem Skript zu antworten
 * — beide warteten dann bis zum Ende der Welt aufeinander.
 */
async function melden(beschreibung, konfig, env = {}, umschlag = null) {
  schreibePayload(umschlag ?? {});
  fall = konfig;
  mitschrift = { issues: [], kommentare: [], pfade: [] };
  // Ein Proxy aus der Umgebung würde 127.0.0.1 umleiten — hier stört er nur.
  const sauber = { ...process.env };
  for (const k of Object.keys(sauber)) if (/^(https?|no)_proxy$/i.test(k)) delete sauber[k];

  const kind = spawn('python3', [SKRIPT, payload], {
    env: { ...sauber, REPO_API, FORGEJO_TOKEN: 'test-token', ...env },
  });
  let ausgabe = '';
  kind.stdout.on('data', (b) => { ausgabe += b; });
  kind.stderr.on('data', (b) => { ausgabe += b; });
  // Ohne diesen Horcher wirft ein fehlendes python3 eine unbehandelte Ausnahme
  // statt eines lesbaren Roten — und die CI zeigte auf die falsche Ursache.
  kind.on('error', (e) => { ausgabe += `python3 nicht startbar: ${e.message}`; });
  const code = await new Promise((r) => kind.on('close', r));
  if (code !== 0) {
    failed++;
    console.error(`✗ ${beschreibung}: Skript endete mit ${code}\n${ausgabe}`);
  }
  return { ...mitschrift, ausgabe };
}

/** Dasselbe Skript in der FRAGE-Form (`--ueberholt`) — es meldet dabei nichts.
 *
 * Diese Form fährt deploy.yml VOR dem Gate: sagt sie `ja`, werden Gate und
 * Deploy übersprungen, statt 28 Minuten des einzigen Runner-Platzes an einen
 * längst überholten Commit zu geben (Deckblatt 1910). Gelesen wird drüben die
 * LETZTE Zeile auf Gleichheit — darum prüft der Test sie auch genau so.
 */
async function fragen(beschreibung, konfig, env = {}, mitApi = true) {
  fall = konfig;
  mitschrift = { issues: [], kommentare: [], pfade: [] };
  const sauber = { ...process.env };
  for (const k of Object.keys(sauber)) if (/^(https?|no)_proxy$/i.test(k)) delete sauber[k];
  const kind = spawn('python3', [SKRIPT, '--ueberholt'], {
    env: { ...sauber, ...(mitApi ? { REPO_API } : {}), FORGEJO_TOKEN: 'test-token', ...env },
  });
  let ausgabe = '';
  kind.stdout.on('data', (b) => { ausgabe += b; });
  kind.stderr.on('data', (b) => { ausgabe += b; });
  kind.on('error', (e) => { ausgabe += `python3 nicht startbar: ${e.message}`; });
  const code = await new Promise((r) => kind.on('close', r));
  if (code !== 0) {
    failed++;
    console.error(`✗ ${beschreibung}: Skript endete mit ${code}\n${ausgabe}`);
  }
  const zeilen = ausgabe.trim().split('\n');
  return { ...mitschrift, ausgabe, urteil: zeilen[zeilen.length - 1] };
}

/** Anmeldung zur Überholt-Prüfung, wie deploy.yml sie für das Gate setzt. */
const ANGEMELDET = { TIP_BRANCH: 'main', TIP_COMMIT: GEPRUEFT, TIP_WORKFLOW: 'deploy.yml' };
const LAUF_DER_SPITZE = [{ id: 2679, commit_sha: SPITZE, workflow_id: 'deploy.yml', status: 'waiting' }];

// ── 1. Der Regelfall bleibt, wie er war ─────────────────────────────────────
{
  // Ohne Anmeldung (call-tests, desktop-autobuild, die Release-Abläufe) darf
  // sich nichts ändern — die dürfen sich wegen Pfad-Filter/Tag-Trigger nie
  // darauf verlassen, dass der überholende Commit selbst geprüft wird.
  const a = await melden('nicht angemeldet', { spitze: SPITZE });
  ok(a.issues.length === 1, 'nicht angemeldeter Workflow meldet wie bisher');
  ok(!a.pfade.some((p) => p.includes('/branches/')),
    'ohne Anmeldung wird die Spitze gar nicht erst abgefragt');

  // Der häufigste Fall überhaupt: ein einzelner Push, niemand drängelt.
  const b = await melden('auf der Spitze', { spitze: GEPRUEFT }, ANGEMELDET);
  ok(b.issues.length === 1, 'Lauf auf der Spitze von main meldet weiter');
  ok(!b.pfade.some((p) => p.includes('/actions/runs')),
    'auf der Spitze wird die Laufliste gar nicht erst geholt');
}

// ── 2. Überholt: der Fall aus #77 ───────────────────────────────────────────
{
  const a = await melden('überholt', { spitze: SPITZE, runs: LAUF_DER_SPITZE }, ANGEMELDET);
  ok(a.issues.length === 0, 'überholter Lauf macht KEINE Aufgabe mehr auf');
  ok(a.kommentare.length === 0, 'überholter Lauf hängt auch keinen Kommentar an');
  ok(/[Uu]eberholter Stand/.test(a.ausgabe), 'der Grund steht im Lauf-Log');

  // Auch mit offenem Ticket gleichen Titels: „schon wieder" wäre schlicht
  // falsch, wenn der gemeldete Zustand zwei Commits alt ist.
  const b = await melden('überholt trotz offenem Ticket', {
    spitze: SPITZE, runs: LAUF_DER_SPITZE,
    offeneIssues: [{ number: 76, title: TITEL }],
  }, ANGEMELDET);
  ok(b.issues.length === 0 && b.kommentare.length === 0,
    'überholt schlägt die Doppel-Sperre — nicht einmal ein Kommentar');
}

// ── 3. Das Netz verliert nichts: jede Unsicherheit meldet ───────────────────
{
  const faelle = [
    ['kein Lauf für die Spitze (Pfad-Filter, `[skip ci]`, Lauf verloren)',
      { spitze: SPITZE, runs: [] }],
    ['der Lauf der Spitze ist abgebrochen — er meldet nie',
      { spitze: SPITZE, runs: [{ id: 1, commit_sha: SPITZE, workflow_id: 'deploy.yml', status: 'cancelled' }] }],
    ['der Lauf der Spitze wurde übersprungen',
      { spitze: SPITZE, runs: [{ id: 1, commit_sha: SPITZE, workflow_id: 'deploy.yml', status: 'skipped' }] }],
    ['für die Spitze läuft nur ein FREMDER Workflow',
      { spitze: SPITZE, runs: [{ id: 1, commit_sha: SPITZE, workflow_id: 'desktop-autobuild.yml', status: 'waiting' }] }],
    ['der Lauf der Spitze wartet auf Freigabe und läuft vielleicht nie an',
      { spitze: SPITZE, runs: [{ id: 1, commit_sha: SPITZE, workflow_id: 'deploy.yml', status: 'waiting', need_approval: true }] }],
    ['die Laufliste ist gar keine Liste (fremdes Antwort-Format)',
      { spitze: SPITZE, runs: null, runsForm: { workflow_runs: { nanu: 1 } } }],
    ['die Spitze ist nicht abrufbar (HTTP 404)', { spitze: SPITZE, branchStatus: 404 }],
    ['die Antwort zur Spitze ist unlesbar', { spitze: SPITZE, branchMuell: true }],
    ['die Laufliste ist unlesbar', { spitze: SPITZE, runsMuell: true }],
  ];
  for (const [name, konfig] of faelle) {
    const r = await melden(name, konfig, ANGEMELDET);
    ok(r.issues.length === 1, `meldet trotzdem: ${name}`);
  }

  // Der stillste Ausfall von allen: ein Forgejo-Update lässt `head_sha` fallen
  // und liefert ungefiltert. Dann brächte IRGENDEIN fremder Lauf das Skript zum
  // Schweigen — darum prüft es commit_sha selbst nach.
  const roh = await melden('head_sha wird vom Server ignoriert', {
    spitze: SPITZE, runsRoh: true,
    runs: [{ id: 1, commit_sha: 'ff'.repeat(20), workflow_id: 'deploy.yml', status: 'waiting' }],
  }, ANGEMELDET);
  ok(roh.issues.length === 1,
    'ein Lauf zu einem FREMDEN Commit bringt das Skript nicht zum Schweigen');

  // Und wenn die Prüfung selbst stolpert: der Auffang um main() herum endet mit
  // 0, eine Ausnahme hier würde die Meldung also ersatzlos schlucken.
  const kaputt = await melden('ein Eintrag der Laufliste ist unbrauchbar', {
    spitze: SPITZE, runsRoh: true, runs: ['kein Objekt'],
  }, ANGEMELDET);
  ok(kaputt.issues.length === 1, 'eine stolpernde Prüfung meldet, statt zu schlucken');
}

// ── 4. Der Melde-Token ist auf Issues zugeschnitten ─────────────────────────
{
  // Ein enger gefasster Token darf die Prüfung nicht still abschalten: das
  // Code-Repo ist anonym lesbar, also wird einmal ohne Token nachgefasst.
  const r = await melden('Token darf die Spitze nicht lesen', {
    spitze: SPITZE, runs: LAUF_DER_SPITZE, branchStatus: 403, tokenNurAnonym: true,
  }, ANGEMELDET);
  ok(r.issues.length === 0, 'bei 403 auf dem Lese-Endpunkt wird ohne Token nachgefasst');
}

// ── Zwei rote Läufe, wie das Gate sie wirklich schreibt ─────────────────────
// Wörtlich aus den Läufen 13906 und 13911 (22.09.2026) gekürzt — der Anlass
// dieses Abschnitts. Beide tragen DENSELBEN Titel; der Unterschied steckt
// allein in der roten Prüfung, und genau den musste die Melde-Stelle vier Tage
// lang nicht sehen können.
const LOG_PHASE1_A = [
  '>>> tests/child-guardian-state.smoke.mjs',
  '>>> tests/guardian-fsk-stale.smoke.mjs',
  '✗ unerlaubte Stufe 16 über Verwalter-Weg → nicht angewendet',
  '❌ 3 Test(s) rot',
].join('\n');
const LOG_PHASE1_B = [
  '>>> tests/guardian-locks.smoke.mjs',
  '✗ ein fremder Verwalter kommt nicht an die Sperre',
  '❌ 1 Test(s) rot',
].join('\n');
const LOG_PHASE2 = [
  '  10 failed',
  '    tests/app-lock-settings.spec.ts:183:3 › PIN-Karte spricht Englisch',
  '[urteil] app-lock-settings.spec.ts:183 › PIN-Karte spricht Englisch — '
    + 'Mindestlänge interpoliert reisst eine echte Zusicherung — kein zweiter Anlauf.',
].join('\n');
const LOG_PHASE0 = [
  ' Phase 0 ROT — 2 Eintrag/Eintraege, alle gesammelt:',
  '   • Ausgang 1 — pnpm lint --quiet',
  '   • Ausgang 2 — npx tsc --noEmit',
].join('\n');

/** Ein Zeitpunkt vor N Stunden, im Format, das Forgejo liefert. */
function vorStunden(n) {
  return new Date(Date.now() - n * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z');
}

/**
 * Die Marke, die das Skript SELBST für diesen Lauf ins Ticket schreibt.
 *
 * Bewusst so herum: der Test rechnet die Kennung NICHT nach. Täte er es, wäre
 * er eine zweite Fassung derselben Ableitung und ginge mit ihr zusammen falsch
 * (A22). Er lässt das Skript ein Ticket anlegen und liest ab, was drinsteht —
 * damit prüft dieselbe Zeile auch gleich, dass die Kennung überhaupt
 * maschinenlesbar im Ticket landet.
 */
async function markeVon(beschreibung, log) {
  const r = await melden(beschreibung, { spitze: GEPRUEFT, offeneIssues: [] }, ANGEMELDET, { body: log });
  const treffer = (r.issues[0]?.body ?? '').match(/<!--\s*ci-fehler:\s*[0-9a-f]{16}\s*-->/);
  ok(r.issues.length === 1 && treffer !== null,
    `das angelegte Ticket trägt die Kennung maschinenlesbar im Body (${beschreibung})`);
  return treffer ? treffer[0] : '<!-- ci-fehler: 0000000000000000 -->';
}

/** Wie markeVon(), aber mit einem ganzen Umschlag statt nur einem Lauf-Text. */
async function markeVonUmschlag(beschreibung, umschlag) {
  const r = await melden(beschreibung, { spitze: GEPRUEFT, offeneIssues: [] }, ANGEMELDET, umschlag);
  const treffer = (r.issues[0]?.body ?? '').match(/<!--\s*ci-fehler:\s*[0-9a-f]{16}\s*-->/);
  ok(r.issues.length === 1 && treffer !== null,
    `das angelegte Ticket trägt die Kennung maschinenlesbar im Body (${beschreibung})`);
  return treffer ? treffer[0] : '<!-- ci-fehler: 1111111111111111 -->';
}

/** Die Frage-Form `--kennung <datei>`: eine Zeile, sonst nichts. */
async function kennungAusProtokoll(log) {
  const datei = join(arbeit, 'lauf.log');
  writeFileSync(datei, log);
  const sauber = { ...process.env };
  for (const k of Object.keys(sauber)) if (/^(https?|no)_proxy$/i.test(k)) delete sauber[k];
  const kind = spawn('python3', [SKRIPT, '--kennung', datei], { env: sauber });
  let ausgabe = '';
  kind.stdout.on('data', (b) => { ausgabe += b; });
  await new Promise((r) => kind.on('close', r));
  return ausgabe.trim();
}

const MARKE_P1A = await markeVon('Phase-1-Lauf A', LOG_PHASE1_A);
const MARKE_P1B = await markeVon('Phase-1-Lauf B', LOG_PHASE1_B);
const MARKE_P2 = await markeVon('Phase-2-Lauf', LOG_PHASE2);
const MARKE_P0 = await markeVon('Phase-0-Lauf', LOG_PHASE0);
const MARKE_EIGEN = await markeVonUmschlag('mitgegebene Kennung',
  { body: LOG_PHASE2, kennung: 'etwas-ganz-eigenes' });
{
  const verschieden = new Set([MARKE_P1A, MARKE_P1B, MARKE_P2, MARKE_P0]);
  ok(verschieden.size === 4,
    'vier verschiedene rote Prüfungen ergeben vier verschiedene Kennungen');
}

// ── 5. Die Doppel-Sperre: gleicher Titel UND gleiche rote Prüfung ───────────
{
  // Ein offenes Ticket legt nur still, wenn es DENSELBEN Fehler nennt. Der
  // Beleg dafür ist seine Marke im Body — die schreibt das Skript selbst.
  const a = await melden('offenes Ticket, gleiche Prüfung, frisch', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 76, title: TITEL, body: MARKE_P1A, created_at: vorStunden(2) }],
  }, ANGEMELDET, { body: LOG_PHASE1_A });
  ok(a.issues.length === 0 && a.kommentare.length === 1,
    'dieselbe rote Prüfung bekommt weiterhin nur einen Kommentar');

  const b = await melden('geschlossenes Ticket zählt nicht', { spitze: GEPRUEFT, offeneIssues: [] }, ANGEMELDET);
  ok(b.issues.length === 1, 'ein Rückfall macht weiterhin ein neues Ticket auf');
}

// ── 6. Die Frage-Form: dasselbe Urteil, nur vorher gestellt ─────────────────
{
  // Das Urteil muss die LETZTE Zeile sein und wörtlich stimmen — drüben wird
  // auf Gleichheit geprüft, nicht auf ein Suchmuster. Ein Diagnose-Satz, der
  // zufällig „ueberholt" enthält, darf nichts überspringen.
  const spitze = await fragen('Frage: auf der Spitze', { spitze: GEPRUEFT }, ANGEMELDET);
  ok(spitze.urteil === 'ueberholt=nein', 'auf der Spitze lautet das Urteil nein');
  ok(spitze.issues.length === 0 && spitze.kommentare.length === 0,
    'die Frage-Form meldet NICHTS — auch nicht, wenn sie nein sagt');

  const alt = await fragen('Frage: überholt', { spitze: SPITZE, runs: LAUF_DER_SPITZE }, ANGEMELDET);
  ok(alt.urteil === 'ueberholt=ja', 'ein überholter Stand mit lebendem Lauf der Spitze sagt ja');
  ok(alt.issues.length === 0 && alt.kommentare.length === 0,
    'auch beim ja wird kein Ticket angefasst');

  // Die wichtigere Hälfte, wie oben: JEDE Unsicherheit muss `nein` ergeben,
  // sonst bleibt ein Stand unausgeliefert liegen, weil ein Lauf sich für
  // überflüssig hielt.
  const unsicher = [
    ['kein Lauf für die Spitze', { spitze: SPITZE, runs: [] }],
    ['der Lauf der Spitze ist abgebrochen',
      { spitze: SPITZE, runs: [{ id: 1, commit_sha: SPITZE, workflow_id: 'deploy.yml', status: 'cancelled' }] }],
    ['für die Spitze läuft nur ein FREMDER Workflow',
      { spitze: SPITZE, runs: [{ id: 1, commit_sha: SPITZE, workflow_id: 'desktop-autobuild.yml', status: 'waiting' }] }],
    ['die Spitze ist nicht abrufbar (HTTP 404)', { spitze: SPITZE, branchStatus: 404 }],
    ['die Laufliste ist unlesbar', { spitze: SPITZE, runsMuell: true }],
    ['ein Eintrag der Laufliste ist unbrauchbar', { spitze: SPITZE, runsRoh: true, runs: ['kein Objekt'] }],
  ];
  for (const [name, konfig] of unsicher) {
    const r = await fragen(`Frage: ${name}`, konfig, ANGEMELDET);
    ok(r.urteil === 'ueberholt=nein', `Frage-Form sagt nein: ${name}`);
  }

  // Nicht angemeldet und gar keine API: beides ist kein Grund zu überspringen.
  const ohneAnmeldung = await fragen('Frage: nicht angemeldet', { spitze: SPITZE, runs: LAUF_DER_SPITZE });
  ok(ohneAnmeldung.urteil === 'ueberholt=nein', 'ohne Anmeldung lautet das Urteil nein');

  const ohneApi = await fragen('Frage: ohne REPO_API', { spitze: SPITZE }, ANGEMELDET, false);
  ok(ohneApi.urteil === 'ueberholt=nein', 'ohne REPO_API lautet das Urteil nein');
}

// ── 7. Der Fall vom 22.09.2026: ein fremdes Ticket legte alles still ────────
// Deckblatt 2213. Seit dem 18.09. stand #146 offen — ein Gate-Bruch in einer
// ANDEREN Datei, längst geheilt, von niemandem geschlossen. Am 22.09. fielen
// drei Läufe über einen NEUEN Bruch, und alle drei endeten mit „Issue #146 ist
// schon offen — Wiederholung als Kommentar angehaengt". Die Auslieferung stand
// drei Stunden, und nichts sagte es: ein Kommentar erreicht niemanden.
{
  const fremd = await melden('anderer Fehler, gleicher Titel', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1B, created_at: vorStunden(2) }],
  }, ANGEMELDET, { body: LOG_PHASE1_A });
  ok(fremd.issues.length === 1 && fremd.kommentare.length === 0,
    'ein Ticket über eine ANDERE rote Prüfung legt nichts still — neues Ticket');

  // Und dasselbe über die Phasen-Grenze: Phase 1 rot und Phase 2 rot sind
  // zwei Zustände, nicht einer.
  const phasen = await melden('Phase 2 rot bei offenem Phase-1-Ticket', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1A, created_at: vorStunden(1) }],
  }, ANGEMELDET, { body: LOG_PHASE2 });
  ok(phasen.issues.length === 1, 'ein anderer Phasen-Bruch bekommt sein eigenes Ticket');

  // Das Ticket von vor 2213 hat gar keine Marke — #146 war genau so eins.
  const ohneMarke = await melden('altes Ticket ohne Kennung', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: 'nur Fließtext', created_at: vorStunden(1) }],
  }, ANGEMELDET, { body: LOG_PHASE1_A });
  ok(ohneMarke.issues.length === 1 && ohneMarke.kommentare.length === 0,
    'ein Ticket ohne Kennung legt nichts still');
}

// ── 8. Die Stilllegung läuft ab ─────────────────────────────────────────────
// Ohne Ablauf schaltet ein unbearbeitetes Ticket genau den Melder ab, der die
// Bearbeitung verlangt — und zwar umso länger, je weniger jemand hinsieht.
{
  const frisch = await melden('gleicher Fehler, 23 h altes Ticket', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1A, created_at: vorStunden(23) }],
  }, ANGEMELDET, { body: LOG_PHASE1_A });
  ok(frisch.issues.length === 0 && frisch.kommentare.length === 1,
    'innerhalb von 24 h bleibt die Wiederholung ein Kommentar');

  const alt = await melden('gleicher Fehler, 25 h altes Ticket', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1A, created_at: vorStunden(25) }],
  }, ANGEMELDET, { body: LOG_PHASE1_A });
  ok(alt.issues.length === 1,
    'ein Ticket über 24 h legt nichts mehr still — der Zustand wird neu gesagt');

  // Der Pfad, der genau die Zahl liefert, die man fürchtet: kein Datum, und
  // „nicht messbar" läse sich wie „ganz frisch".
  for (const [name, datum] of [['ohne created_at', undefined], ['mit unlesbarem Datum', 'neulich']]) {
    const r = await melden(name, {
      spitze: GEPRUEFT,
      offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1A, created_at: datum }],
    }, ANGEMELDET, { body: LOG_PHASE1_A });
    ok(r.issues.length === 1, `ein Ticket ${name} legt nichts still — im Zweifel melden`);
  }
}

// ── 9. Die Lärm-Grenze hält in die andere Richtung ──────────────────────────
// Sie muss so hart halten wie die Meldung selbst: derselbe Bruch auf acht
// Commits hintereinander (die Strecke vom 19.09.) bleibt EIN Ticket.
{
  let neueTickets = 0;
  let kommentare = 0;
  for (let lauf = 0; lauf < 8; lauf++) {
    const r = await melden(`Wiederholung ${lauf + 1}`, {
      spitze: GEPRUEFT,
      offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1A, created_at: vorStunden(3) }],
    }, ANGEMELDET, { body: LOG_PHASE1_A });
    neueTickets += r.issues.length;
    kommentare += r.kommentare.length;
  }
  ok(neueTickets === 0 && kommentare === 8,
    'acht Läufe über DENSELBEN Bruch ergeben 0 neue Tickets und 8 Kommentare');

  // Und der Melder, der im Takt läuft (Deploy-Wächter), schweigt ganz.
  const takt = await melden('REPORT_ONLY_NEW bei gleicher Prüfung', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1A, created_at: vorStunden(3) }],
  }, { ...ANGEMELDET, REPORT_ONLY_NEW: '1' }, { body: LOG_PHASE1_A });
  ok(takt.issues.length === 0 && takt.kommentare.length === 0,
    'REPORT_ONLY_NEW schweigt bei derselben Prüfung ganz');

  // Aber auch er meldet, wenn der Fehler ein anderer ist.
  const taktNeu = await melden('REPORT_ONLY_NEW bei anderer Prüfung', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P1B, created_at: vorStunden(3) }],
  }, { ...ANGEMELDET, REPORT_ONLY_NEW: '1' }, { body: LOG_PHASE1_A });
  ok(taktNeu.issues.length === 1, 'REPORT_ONLY_NEW meldet einen ANDEREN Fehler trotzdem');
}

// ── 10. Wer die Kennung selbst mitgibt, sticht die Ableitung ────────────────
{
  const a = await melden('eigene Kennung, gleiche wie das Ticket', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_EIGEN, created_at: vorStunden(1) }],
  }, ANGEMELDET, { body: LOG_PHASE2, kennung: 'etwas-ganz-eigenes' });
  ok(a.issues.length === 0 && a.kommentare.length === 1,
    'eine mitgegebene Kennung entscheidet, nicht der Lauf-Text');

  // Gegenprobe: derselbe Lauf-Text, andere mitgegebene Kennung → neues Ticket.
  const b = await melden('eigene Kennung, andere als das Ticket', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_EIGEN, created_at: vorStunden(1) }],
  }, ANGEMELDET, { body: LOG_PHASE2, kennung: 'etwas-anderes' });
  ok(b.issues.length === 1, 'eine andere mitgegebene Kennung meldet neu');

  // Und der Weg, den deploy.yml wirklich geht: die Kennung kommt aus der
  // Umgebung, weil /tmp/issue.json genau das bleiben muss, was der Not-Weg
  // (`curl -d @/tmp/issue.json`) an Forgejo schicken darf.
  const c = await melden('Kennung aus der Umgebung', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_EIGEN, created_at: vorStunden(1) }],
  }, { ...ANGEMELDET, REPORT_KENNUNG: 'etwas-ganz-eigenes' }, { body: LOG_PHASE1_A });
  ok(c.issues.length === 0 && c.kommentare.length === 1,
    'die Umgebung sticht den Lauf-Text — und trifft dieselbe Kennung');

  // Die Ableitung aus dem GANZEN Protokoll ist dieselbe Funktion — sonst
  // liefen zwei Fassungen auseinander. Hier gemessen statt behauptet.
  const ausProtokoll = await kennungAusProtokoll(LOG_PHASE2);
  ok(/app-lock-settings\.spec\.ts:183/.test(ausProtokoll),
    `--kennung nennt die rote Prüfung: ${ausProtokoll.slice(0, 60)}`);
  const d = await melden('Kennung aus --kennung durchgereicht', {
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: MARKE_P2, created_at: vorStunden(1) }],
  }, { ...ANGEMELDET, REPORT_KENNUNG: ausProtokoll }, { body: 'nur ein Rest' });
  ok(d.issues.length === 0 && d.kommentare.length === 1,
    'was --kennung ausgibt, trifft dieselbe Marke wie die Ableitung aus dem Body');
}

// ── 11. Phase 1b/1c: die rote Datei, nicht die zuletzt gelaufene ──────────
// Deckblatt 1644, Lauf 4107 (03.09.2026). 1b/1c laufen ALLE Smokes durch und
// nennen die roten gesammelt am Ende. Das letzte `>>>` ist dort die zuletzt
// GELAUFENE Datei — die Kennung muss an der roten hängen, sonst wären zwei
// verschiedene rote Dateien mit demselben Schluss-Smoke ein Fehler.
{
  const sammel = (rot) => [
    '── Phase 1c: Daemon-Smokes (alle, per Glob) ──────',
    '>>> daemon/a.smoke.mjs', '✗ irgendein Halt', '>>> daemon/b.smoke.mjs',
    '>>> daemon/smoke.mjs', '✗ irgendein Halt', '>>> daemon/z.smoke.mjs', '',
    'Phase 1c ROT — diese Daemon-Smokes sind fehlgeschlagen:',
    ...rot.map((f) => `   ✗ ${f}`),
  ].join('\n');
  const a = await kennungAusProtokoll(sammel(['daemon/a.smoke.mjs']));
  const b = await kennungAusProtokoll(sammel(['daemon/smoke.mjs']));
  ok(a.includes('daemon/a.smoke.mjs') && !a.includes('z.smoke'),
    `1c: die Kennung nennt die ROTE Datei, nicht die zuletzt gelaufene (${a})`);
  ok(a !== b, 'zwei verschiedene rote Daemon-Smokes ergeben zwei Kennungen');
}

// ── 12. „Derselbe Fehler" nur, wo er belegt ist ─────────────────────────────
// Deckblatt 1644: an #108 (03.09.) und #121 (09.09.) stand fünfmal „derselbe
// Fehler" unter verschiedenen Ursachen. Geprüft wird die BEZIEHUNG, nicht ein
// Wortlaut: ein Kommentar, dessen Kennung nur Titel oder Phase ist, darf nicht
// dieselbe Behauptung tragen wie einer mit belegter roter Prüfung — und jeder
// Kommentar nennt die Kennung SEINES Laufs, damit zwei Ursachen nie gleich
// aussehen.
{
  /** Der Kopf eines Kommentars ohne das, was darin zitiert wird. */
  const kopf = (c) => (c ?? '').split('\n')[0].replace(/`[^`]*`/g, '``');
  const offen = (marke) => ({
    spitze: GEPRUEFT,
    offeneIssues: [{ number: 146, title: TITEL, body: marke, created_at: vorStunden(1) }],
  });

  // Belegt: dieselbe rote Prüfung wie das Ticket.
  const belegt = await melden('belegte Wiederholung', offen(MARKE_P1A), ANGEMELDET, { body: LOG_PHASE1_A });
  ok(belegt.kommentare.length === 1, 'belegte Wiederholung → Kommentar');

  // Nicht belegt: zwei Phase-2-Läufe ohne `[urteil]`, mit VERSCHIEDENEM Text.
  const ohneUrteil = (x) => `── Phase 2: Browser-E2E (Playwright) ────\n${x}\n   Auch im zweiten Anlauf rot. Gate bleibt rot.`;
  const MARKE_NUR_P2 = await markeVon('Phase 2 ohne Urteil', ohneUrteil('Fehler A'));
  const nurPhase = await melden('Phase-2-Wiederholung ohne Urteil', offen(MARKE_NUR_P2), ANGEMELDET,
    { body: ohneUrteil('ein ganz anderer Fehler B') });
  ok(nurPhase.kommentare.length === 1 && nurPhase.issues.length === 0,
    'ohne ablesbare Prüfung fällt die Wiederholung weiter in EIN Ticket (keine Flut)');
  ok(kopf(nurPhase.kommentare[0]?.body) !== kopf(belegt.kommentare[0]?.body),
    'ein unbelegter Kommentar trägt NICHT die Behauptung eines belegten');

  // Nur der Titel (Melder ohne Phasen-Vokabular): dieselbe Beziehung.
  const MARKE_TITEL = await markeVon('nur Titel', 'irgendein Text ohne Vokabular');
  const nurTitel = await melden('Titel-Wiederholung', offen(MARKE_TITEL), ANGEMELDET, { body: 'anderer Text' });
  ok(kopf(nurTitel.kommentare[0]?.body) !== kopf(belegt.kommentare[0]?.body),
    'ein Kommentar, dessen Kennung nur der Titel ist, behauptet keine gleiche Ursache');

  // Gegenprobe über die Mitgabe: eine Kennung aus --kennung, die nur die Phase
  // kennt, ist genauso unbelegt wie eine aus dem Body abgeleitete.
  const nurPhaseAusProtokoll = await kennungAusProtokoll(ohneUrteil('Fehler A'));
  const mitgegeben = await melden('Phase-Kennung aus der Umgebung', offen(MARKE_NUR_P2),
    { ...ANGEMELDET, REPORT_KENNUNG: nurPhaseAusProtokoll }, { body: 'Rest' });
  ok(kopf(mitgegeben.kommentare[0]?.body) === kopf(nurPhase.kommentare[0]?.body),
    'eine mitgegebene Phasen-Kennung bleibt unbelegt');

  // Jeder Kommentar nennt die Kennung seines Laufs.
  const eigene = await kennungAusProtokoll(LOG_PHASE1_A);
  ok(eigene !== '' && (belegt.kommentare[0]?.body ?? '').split('\n')[0].includes(eigene),
    'der Kommentar nennt die rote Prüfung seines Laufs');
}

// ── 13. Das Feld steht OBEN, der Befund reist maschinenlesbar mit (2329) ───
// Von 59 Deploy-Failure-Meldungen trugen 34 keine Fehler-Zeile: die rote
// Prüfung stand, wenn überhaupt, unter einer Test-Ausgabe, die an ihr
// vorbeigerollt war. Was rot ist, gehört an den Kopf — und die Zentrale zählt
// es an der Marke, nicht am Text.
{
  const r = await melden('Feld im Kopf', { spitze: GEPRUEFT, offeneIssues: [] }, ANGEMELDET,
    { body: LOG_PHASE1_A });
  const leib = r.issues[0]?.body ?? '';
  ok(leib.startsWith('**Rote Prüfung:** `tests/guardian-fsk-stale.smoke.mjs`'),
    `das Ticket beginnt mit der roten Prüfung (${leib.split('\n')[0].slice(0, 70)})`);
  ok(leib.indexOf('**Rote Prüfung') < leib.indexOf('>>> tests/child-guardian-state'),
    'das Feld steht VOR der Test-Ausgabe');
  const befund = (leib.match(/<!-- ci-befund: (\{.*\}) -->/) ?? [])[1];
  let gelesen = null;
  try { gelesen = JSON.parse(befund); } catch { /* bleibt null */ }
  ok(gelesen?.pruefungen?.[0]?.schluessel?.startsWith('tests/guardian-fsk-stale.smoke.mjs'),
    'der Befund steht als JSON-Marke im Body, mit Zählschlüssel');

  // Mitgegeben aus dem GANZEN Protokoll sticht er den Ausschnitt im Body.
  const ganz = JSON.stringify({ lesbar: true, phase: 'Phase 1', grund: null,
    pruefungen: [{ pruefung: 'tests/aus-dem-ganzen-lauf.smoke.mjs', zusicherung: 'riss oben' }] });
  const m = await melden('Befund aus der Umgebung', { spitze: GEPRUEFT, offeneIssues: [] },
    { ...ANGEMELDET, REPORT_BEFUND: ganz }, { body: LOG_PHASE1_A });
  ok((m.issues[0]?.body ?? '').startsWith('**Rote Prüfung:** `tests/aus-dem-ganzen-lauf.smoke.mjs`'),
    'REPORT_BEFUND füllt das Feld, nicht der Ausschnitt');

  // Nichts ablesbar: das Feld sagt es, statt zu fehlen.
  const n = await melden('nichts ablesbar', { spitze: GEPRUEFT, offeneIssues: [] }, ANGEMELDET,
    { body: 'irgendein Text ohne Vokabular' });
  ok((n.issues[0]?.body ?? '').startsWith('**Rote Prüfung:** nicht ablesbar'),
    'ohne ablesbare Prüfung steht „nicht ablesbar" oben — nie ein leeres Feld');
}

server.close();
console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
