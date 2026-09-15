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
writeFileSync(payload, JSON.stringify({ title: TITEL, body: 'Testlauf' }));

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
async function melden(beschreibung, konfig, env = {}) {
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

// ── 5. Die Doppel-Sperre steht unverändert ──────────────────────────────────
{
  const a = await melden('offenes Ticket, nicht überholt', {
    spitze: GEPRUEFT, offeneIssues: [{ number: 76, title: TITEL }],
  }, ANGEMELDET);
  ok(a.issues.length === 0 && a.kommentare.length === 1,
    'offenes Ticket gleichen Titels bekommt weiterhin nur einen Kommentar');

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

server.close();
console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
