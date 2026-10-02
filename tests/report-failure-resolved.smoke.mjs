// Guard: a green CI job closes the open reports it would itself have opened on
// red — and nothing else (2737).
//
// Occasion (01.10.2026): since 2608u nothing closed a CI report. Five
// `[Deploy-Failure]` issues stood open while the gate and the deploy had been
// green for hours, and the routine „Offene Fehler-Meldung der Prüfläufe"
// answered „ja" for a red that no longer existed.
//
// The dangerous direction is closing too much: a report of ANOTHER job, or one
// under a title that merely starts the same, must stay open — closing it would
// hide a current red. So most cases below are about what stays open, and about
// every failure ending with nothing written and exit 0 (a green run never turns
// red over a report).
//
// The second half reads deploy.yml: each job that closes on green names
// exactly the titles that job opens on red. A renamed report title would
// otherwise leave its issues open for good, silently.
//
// Checked is the BEHAVIOUR: the real script runs against a made-up Forgejo
// server and the test looks at what was written.
//
// Runs as:  node tests/report-failure-resolved.smoke.mjs

import { createServer } from 'http';
import { spawn } from 'child_process';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SCRIPT = fileURLToPath(new URL('../.forgejo/scripts/report-failure.py', import.meta.url));
const WORKFLOW = fileURLToPath(new URL('../.forgejo/workflows/deploy.yml', import.meta.url));
const GATE = '[Deploy-Failure] Core flow gate red — deploy stopped';
const DEPLOY = '[Deploy-Failure] Aregoland deploy failed';
const COMMIT = '5c2607061ebf4ee1eb4cbb1888d0000000000000';

// ── Made-up Forgejo server ──────────────────────────────────────────────────
// `issues` is the open list it serves; `answer` overrides a route's status;
// `log` collects what the script wrote.
let issues = [];
let answer = {};
let existingComments = {};
let log = { comments: [], closed: [], patches: [] };

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET' && url.pathname === '/api/v1/repos/o/r/issues') {
      if (answer.list) return send(answer.list, { message: 'nope' });
      const page = Number(url.searchParams.get('page') || 1);
      const limit = Number(url.searchParams.get('limit') || 50);
      return send(200, issues.slice((page - 1) * limit, page * limit));
    }
    const m = url.pathname.match(/^\/api\/v1\/repos\/o\/r\/issues\/(\d+)(\/comments)?$/);
    if (m && req.method === 'GET' && m[2]) {
      if (answer.comments) return send(answer.comments, { message: 'nope' });
      return send(200, existingComments[Number(m[1])] ?? []);
    }
    if (m && req.method === 'POST' && m[2]) {
      if (answer.comment) return send(answer.comment, { message: 'refused' });
      log.comments.push({ n: Number(m[1]), body: JSON.parse(body).body });
      return send(201, { id: 1 });
    }
    if (m && req.method === 'PATCH' && !m[2]) {
      const p = JSON.parse(body);
      log.patches.push({ n: Number(m[1]), ...p });
      if (answer.patch) return send(answer.patch, { message: 'refused' });
      if (p.state === 'closed') log.closed.push(Number(m[1]));
      return send(201, { number: Number(m[1]), state: p.state });
    }
    send(404, { message: 'not found' });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const API = `http://127.0.0.1:${server.address().port}/api/v1/repos/o/r/issues`;

function run(titles, env = {}) {
  return new Promise((resolve) => {
    const p = spawn('python3', [SCRIPT, '--resolved', ...titles], {
      env: {
        PATH: process.env.PATH,
        REPO_API: API,
        FORGEJO_TOKEN: 't',
        RUN_URL: 'https://forgejo.example/o/r/actions/runs/7384',
        GEPRUEFT: COMMIT,
        ...env,
      },
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}
function reset(list, over = {}, comments = {}) {
  issues = list;
  answer = over;
  existingComments = comments;
  log = { comments: [], closed: [], patches: [] };
}
const issue = (number, title, extra = {}) => ({ number, title, state: 'open', ...extra });

// ── 1. Closes its own titles, leaves every other one open ───────────────────
reset([
  issue(256, GATE),
  issue(252, GATE),
  issue(250, DEPLOY),
  issue(254, '[Backup-Failure] The Forgejo backup differs from the repo'),
  issue(260, `${GATE} (other)`),
  issue(261, GATE, { pull_request: { merged: false } }),
]);
let r = await run([GATE]);
ok(r.code === 0, 'green gate: exit 0');
ok(JSON.stringify([...log.closed].sort()) === JSON.stringify([252, 256]),
  `green gate closes exactly the open gate reports (closed: ${log.closed})`);
ok(!log.closed.includes(250), 'a deploy report stays open when only the gate is green');
ok(!log.closed.includes(254), "another reporter's issue stays open");
ok(!log.closed.includes(260), 'a title that only starts the same stays open');
ok(!log.closed.includes(261), 'a pull request under the same title is left alone');
ok(log.comments.length === 2 && log.comments.every((c) => [252, 256].includes(c.n)),
  'each closed issue got one comment, no other issue got one');
ok(log.comments.every((c) => c.body.includes('runs/7384') && c.body.includes(COMMIT)),
  'the comment names the green run and the tested commit');

// ── 2. Two titles in one call (the deploy job) ──────────────────────────────
const UNSIGNED = '[Deploy-Failure] Build unsigned on the build server — not delivered';
reset([issue(250, DEPLOY), issue(251, UNSIGNED), issue(256, GATE)]);
r = await run([DEPLOY, UNSIGNED]);
ok(JSON.stringify([...log.closed].sort()) === JSON.stringify([250, 251]),
  `green deploy closes both of its titles and not the gate's (closed: ${log.closed})`);

// ── 3. Pagination: a match on the second page is closed too ─────────────────
const filler = Array.from({ length: 50 }, (_, i) => issue(1000 + i, `[Other] ${i}`));
reset([...filler, issue(300, GATE)]);
r = await run([GATE]);
ok(log.closed.length === 1 && log.closed[0] === 300, 'a report on page 2 is closed');

// ── 4. Every failure writes nothing and stays exit 0 ────────────────────────
reset([issue(256, GATE)]);
r = await run([GATE], { FORGEJO_TOKEN: '' });
ok(r.code === 0 && log.closed.length === 0 && log.comments.length === 0,
  'no token: nothing written, exit 0');

reset([issue(256, GATE)], { list: 500 });
r = await run([GATE]);
ok(r.code === 0 && log.closed.length === 0 && log.comments.length === 0,
  'issue list not readable: nothing written, exit 0');

reset([issue(256, GATE)], { comment: 403 });
r = await run([GATE]);
ok(r.code === 0 && log.patches.length === 0,
  'comment refused: the issue is NOT closed without its reason, exit 0');

reset([issue(256, GATE)], { patch: 403 });
r = await run([GATE]);
ok(r.code === 0 && log.closed.length === 0 && /left open/.test(r.out),
  'close refused: said so, exit 0');

reset([issue(256, GATE)]);
r = await run([]);
ok(r.code === 0 && log.patches.length === 0 && log.comments.length === 0,
  'no title given: nothing closed');

// ── 4b. A run never closes its own report (2786f) ────────────────────────────
// The run in `run()` is runs/7384. A report it wrote — in the body, or as the
// repeat comment on an older issue — stays open even though the job ends green.
const OWN = 'https://forgejo.example/o/r/actions/runs/7384';
reset([
  issue(400, UNSIGNED, { body: `**Forgejo run:** ${OWN} (Run #7384)` }),
  issue(401, UNSIGNED, { body: '**Forgejo run:** https://forgejo.example/o/r/actions/runs/7001' }),
  issue(402, UNSIGNED, { body: '**Forgejo run:** https://forgejo.example/o/r/actions/runs/7002' }),
], {}, { 402: [{ body: `**Again** — ${OWN}` }] });
r = await run([DEPLOY, UNSIGNED]);
ok(r.code === 0 && !log.closed.includes(400), `a report whose body names this run stays open (closed: ${log.closed})`);
ok(!log.closed.includes(402), 'a report this run commented on stays open');
ok(log.closed.includes(401), 'counter-check: an older run\'s report is closed');
ok(!log.comments.some((c) => c.n === 400 || c.n === 402), 'the left ones got no „green again" comment');

reset([issue(403, UNSIGNED, { body: 'older' })], { comments: 500 });
r = await run([UNSIGNED]);
ok(r.code === 0 && log.closed.length === 0 && /left open/.test(r.out),
  'comments not readable: it is not known who wrote it — left open, exit 0');

server.close();

// ── 5. deploy.yml: each job closes exactly the titles it opens ──────────────
// A job's block runs from `  <name>:` at two spaces to the next such line.
const yml = readFileSync(WORKFLOW, 'utf8');
function jobBlock(name) {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[a-z][\w-]*:\s*$/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}
for (const job of ['core-flows-gate', 'deploy', 'deploy-manual']) {
  const block = jobBlock(job);
  const opened = new Set([...block.matchAll(/"title": "(\[Deploy-Failure\][^"]+)"/g)].map((m) => m[1]));
  const resolvedCall = block.match(/report-failure\.py --resolved((?:\s*\\\n\s*"[^"]+")+)/);
  const closed = new Set(resolvedCall ? [...resolvedCall[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : []);
  ok(opened.size > 0, `${job}: opens reports under ${opened.size} title(s)`);
  ok(resolvedCall !== null && /if: success\(\)/.test(block.slice(block.lastIndexOf('- name:', resolvedCall.index))),
    `${job}: closes on green (if: success())`);
  ok(opened.size === closed.size && [...opened].every((t) => closed.has(t)),
    `${job}: closes exactly the titles it opens (opens ${[...opened].join(' | ')}; closes ${[...closed].join(' | ')})`);

  // 2786f: every title it closes is opened by a step that ENDS THE JOB RED —
  // so a run that reported never reaches its own close step. A reporting step
  // under `if: failure()` is red already; any other must `exit 1` and must not
  // carry `continue-on-error`.
  const steps = block.split(/\n(?=\s+- name:)/);
  for (const title of closed) {
    const opener = steps.find((st) => st.includes(`"title": "${title}"`));
    const red = !!opener && !/continue-on-error:\s*true/.test(opener)
      && (/if:\s*failure\(\)/.test(opener) || /\n\s+exit 1\s*$/.test(opener.trimEnd() + '\n') || /\bexit 1\s*\n/.test(opener));
    ok(red, `${job}: the step that opens „${title}" ends the job red`);
  }
  const closeStep = steps.find((st) => st.includes('--resolved')) ?? '';
  for (const id of [...block.matchAll(/if: steps\.(\w+)\.outputs\.ota_unsigniert == '1'/g)].map((m) => m[1])) {
    ok(closeStep.includes(`steps.${id}.outputs.ota_unsigniert != '1'`),
      `${job}: the close step leaves out the run that reported the unsigned build (steps.${id})`);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) red`);
  process.exit(1);
}
console.log('\nreport-failure --resolved: all green');
