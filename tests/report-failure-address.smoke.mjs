// Guard: the CI report path finds its address even when nobody hands it in, and
// a watcher whose report did not arrive does not look green.
//
// Occasion (cover sheet 1417): the hourly SSH flood watcher passed REPO_API from
// `secrets.REPO_API` — a secret that never existed. The expression came out
// empty, report-failure.py gave up with "REPO_API nicht gesetzt", and the run
// still ended green: both report branches fell silent together, from the day
// the watcher was built.
//
// Three things are held here, all by BEHAVIOUR — the real script runs against
// a staged Forgejo server:
//   1. Without REPO_API the script derives the address from the run
//      (GITHUB_SERVER_URL + GITHUB_REPOSITORY), and REPO_API still wins.
//   2. REPORT_STRICT=1 ends with 1 exactly when nothing arrived, and with 0
//      when a ticket stands (new, or already open and deliberately silent).
//      Without it the script keeps ending with 0 — the other workflows hang a
//      direct POST onto a non-zero exit, and that would double every report.
//   3. No workflow reads the address from a secret, and every REPO_API line
//      has the one form the runner can fill.
//
// Runs as:  node tests/report-failure-address.smoke.mjs

import { createServer } from 'http';
import { spawn } from 'child_process';
import { writeFileSync, mkdtempSync, readdirSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SCRIPT = fileURLToPath(new URL('../.forgejo/scripts/report-failure.py', import.meta.url));
const WORKFLOWS = fileURLToPath(new URL('../.forgejo/workflows/', import.meta.url));
const TITLE = '[SSH-Schutz-Failure] Der SSH-Flut-Wächter läuft nicht';

const work = mkdtempSync(join(tmpdir(), 'report-address-'));
const payload = join(work, 'issue.json');
writeFileSync(payload, JSON.stringify({ title: TITLE, body: 'Testlauf' }));

// ── Staged Forgejo server ──────────────────────────────────────────────────
let scene = {};
let log = { issues: [], paths: [] };

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  log.paths.push(`${req.method} ${url.pathname}`);
  const send = (code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && url.pathname.endsWith('/issues')) {
    const page = Number(url.searchParams.get('page') || '1');
    return send(200, page === 1 ? (scene.openIssues ?? []) : []);
  }
  let body = '';
  req.on('data', (b) => { body += b; });
  req.on('end', () => {
    if (req.method === 'POST' && url.pathname.endsWith('/issues')) {
      if (scene.postStatus) return send(scene.postStatus, { message: 'nein' });
      log.issues.push({ path: url.pathname, ...JSON.parse(body) });
      return send(201, { number: 99 });
    }
    return send(404, { message: 'unknown' });
  });
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const REPO_API = `${BASE}/api/v1/repos/o/r/issues`;
const RUN = { GITHUB_SERVER_URL: BASE, GITHUB_REPOSITORY: 'o/r' };

/** Run the script once; returns what it posted, its output and exit code.
 * Asynchronous on purpose: spawnSync would block the staged server. */
async function report(setup, env) {
  scene = setup;
  log = { issues: [], paths: [] };
  const clean = { ...process.env };
  for (const k of Object.keys(clean)) {
    if (/^(https?|no)_proxy$/i.test(k) || /^(REPO_API|GITHUB_|REPORT_|TIP_)/.test(k)) delete clean[k];
  }
  const child = spawn('python3', [SCRIPT, payload], {
    env: { ...clean, FORGEJO_TOKEN: 'test-token', ...env },
  });
  let out = '';
  child.stdout.on('data', (b) => { out += b; });
  child.stderr.on('data', (b) => { out += b; });
  child.on('error', (e) => { out += `python3 not startable: ${e.message}`; });
  const code = await new Promise((r) => child.on('close', r));
  return { ...log, out, code };
}

// ── 1. The address ─────────────────────────────────────────────────────────
{
  const a = await report({}, { ...RUN });
  ok(a.issues.length === 1 && a.issues[0].path === '/api/v1/repos/o/r/issues',
    'without REPO_API the address is derived from the run and the ticket stands');
  ok(/derived from the run/.test(a.out), 'the derivation says so in the run log');

  const b = await report({}, { ...RUN, GITHUB_REPOSITORY: 'x/y', REPO_API });
  ok(b.issues.length === 1 && b.issues[0].path === '/api/v1/repos/o/r/issues',
    'a handed-in REPO_API wins over the derivation');

  const c = await report({}, { REPO_API: '', GITHUB_SERVER_URL: BASE });
  ok(c.issues.length === 0 && /not derivable/.test(c.out),
    'half a run context derives nothing and says so');
}

// ── 2. Strict: red exactly when nothing arrived ────────────────────────────
{
  const none = await report({}, { REPORT_STRICT: '1' });
  ok(none.code === 1, `no address at all → exit 1 under REPORT_STRICT (got ${none.code})`);

  const noToken = await report({}, { ...RUN, REPORT_STRICT: '1', FORGEJO_TOKEN: '' });
  ok(noToken.code === 1, `no token → exit 1 under REPORT_STRICT (got ${noToken.code})`);

  const refused = await report({ postStatus: 500 }, { ...RUN, REPORT_STRICT: '1' });
  ok(refused.code === 1, `Forgejo refuses the ticket → exit 1 (got ${refused.code})`);

  const landed = await report({}, { ...RUN, REPORT_STRICT: '1' });
  ok(landed.code === 0 && landed.issues.length === 1, 'ticket created → exit 0');

  // The open ticket is the one the landed run just wrote — same title, same
  // marker in the body, so the dedup recognises it as the same finding.
  const open = await report(
    { openIssues: [{ number: 7, title: TITLE, body: landed.issues[0]?.body ?? '',
      created_at: new Date().toISOString() }] },
    { ...RUN, REPORT_STRICT: '1', REPORT_ONLY_NEW: '1' });
  ok(open.code === 0 && open.issues.length === 0,
    `already open and deliberately silent counts as arrived → exit 0 (got ${open.code})`);

  const lenient = await report({ postStatus: 500 }, { ...RUN });
  ok(lenient.code === 0, 'without REPORT_STRICT a failed report still ends with 0');
  const lenientNone = await report({}, {});
  ok(lenientNone.code === 0, 'without REPORT_STRICT a missing address still ends with 0');
}

// ── 3. The workflows ───────────────────────────────────────────────────────
{
  const CANON = 'REPO_API: ${{ github.server_url }}/api/v1/repos/${{ github.repository }}/issues';
  let lines = 0;
  for (const name of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    const text = readFileSync(join(WORKFLOWS, name), 'utf8');
    warnPoint(!/secrets\.REPO_API\b/.test(text), `${name}: reads no address from a secret`);
    for (const line of text.split('\n')) {
      if (!/^\s*REPO_API:/.test(line)) continue;
      lines++;
      warnPoint(line.trim() === CANON, `${name}: REPO_API has the canonical form — ${line.trim()}`);
    }
  }
  warnPoint(lines > 0, `REPO_API lines were found at all (${lines})`);
  const watcher = readFileSync(join(WORKFLOWS, 'ssh-flut-waechter.yml'), 'utf8');
  warnPoint((watcher.match(/REPORT_STRICT: '1'/g) || []).length === 2,
    'the SSH flood watcher reports strictly in both branches');
}

server.close();
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
