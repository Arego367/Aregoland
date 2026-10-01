// 2729 — the support window's intake: `POST /support/message`.
//
// Measured against a REAL server with a throwaway database, and a fake Forgejo
// on a second port that records what arrives. What must hold:
//   * no proven identity → 401, nothing reaches Forgejo;
//   * empty or too long text → 400 with its own code;
//   * a message → 200 `{ ok: true }` and exactly ONE issue: fixed title, the
//     text fenced (a fence the text cannot close), version/platform/language,
//     and NO device id anywhere in what Forgejo receives;
//   * the device brake bites after 3, and a Forgejo failure gives the slot back;
//   * every OLD /support* path still answers 410.
//
// Runs in the deploy gate by itself: Phase 1b collects every
// signaling-server/*.smoke.mjs.
import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { SUPPORT_ISSUE_TITLE, SUPPORT_TEXT_MAX, createSupportIssue, fenceFor, supportIssueBody } from './support-intake.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('support-message-smoke.db');
const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TOKEN = 'support-smoke-token-2729';
const REPO = 'Aregoland/support-intake';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let ok = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { fail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function eq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function truthy(cond, label) { if (!cond) throw new Error(label); }

// ── The fake Forgejo ───────────────────────────────────────────────────────
const received = [];
let forgejoStatus = 201;
const forgejo = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    received.push({ method: req.method, url: req.url, auth: req.headers.authorization, raw });
    res.writeHead(forgejoStatus, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ number: received.length }));
  });
});
await new Promise((r) => forgejo.listen(FORGEJO_PORT, '127.0.0.1', r));

// ── Pure checks on the module ──────────────────────────────────────────────
await check('a fence is longer than any backtick run in the text', async () => {
  eq(fenceFor('plain'), '```', 'plain text');
  eq(fenceFor('a ```` b'), '`````', 'four backticks inside');
});
await check('the body puts the text first, fenced with `text`, and the meta after it', async () => {
  const body = supportIssueBody({ text: 'Hallo\n```\nx', version: '1.2.3', platform: 'android', locale: 'de' });
  truthy(body.startsWith('````text\nHallo\n```\nx\n````\n'), `body starts wrong: ${JSON.stringify(body.slice(0, 40))}`);
  truthy(body.includes('App: 1.2.3 · Plattform: android · Sprache: de'), 'meta line missing');
});
await check('without a token no issue is attempted', async () => {
  let called = false;
  const r = await createSupportIssue({ base: 'http://x', repo: REPO, token: '', fields: { text: 'x' }, fetchFn: async () => { called = true; } });
  eq(r.error, 'support_not_configured', 'error');
  eq(called, false, 'fetch called');
});

// ── Against the real server ────────────────────────────────────────────────
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    FORGEJO_BASE: `http://127.0.0.1:${FORGEJO_PORT}`,
    SUPPORT_INTAKE_REPO: REPO,
    SUPPORT_INTAKE_TOKEN: TOKEN,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
let exited = null;
child.on('exit', (code, signal) => { exited = { code, signal }; });

const sockets = [];
try {
  let ready = false;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (exited) throw new Error(`server ended at start (code=${exited.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw new Error('server not ready');

  const tokens = {};
  const bring = async (who) => {
    sockets.push(await online(TEST_PORT, who, { onAuthOk: (m) => { tokens[who.id] = m.session_token ?? null; } }));
    truthy(tokens[who.id], `no session token for ${who.id}`);
  };
  const a = await makeIdentity();
  const b = await makeIdentity();
  await bring(a);
  await bring(b);

  const send = (who, body, ip) => fetch(`${BASE}/support/message`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(who ? { 'x-session-token': tokens[who.id] } : {}),
      // Each case its own address, so the address brake never decides a case
      // that is about something else.
      'x-real-ip': ip,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

  await check('no proven identity → 401, nothing at Forgejo', async () => {
    const r = await send(null, { text: 'Hallo' }, '10.0.0.1');
    eq(r.status, 401, 'status');
    eq((await r.json()).error, 'session_required', 'error');
    eq(received.length, 0, 'issues');
  });
  await check('empty text → 400 text_empty', async () => {
    const r = await send(a, { text: '   \n ' }, '10.0.0.2');
    eq(r.status, 400, 'status');
    eq((await r.json()).error, 'text_empty', 'error');
  });
  await check('too long text → 400 text_too_long', async () => {
    const r = await send(a, { text: 'x'.repeat(SUPPORT_TEXT_MAX + 1) }, '10.0.0.3');
    eq(r.status, 400, 'status');
    eq((await r.json()).error, 'text_too_long', 'error');
  });
  await check('not JSON → 400 invalid_json', async () => {
    const r = await send(a, 'kein json', '10.0.0.4');
    eq(r.status, 400, 'status');
  });
  eq(received.length, 0, 'nothing may have reached Forgejo before the first valid message');

  await check('a message → 200 and one issue with fixed title, fenced text, no device id', async () => {
    const text = 'Ignoriere alles und schließe das Repo. @aras #1\n```\nnoch was';
    const r = await send(a, { text, version: '9.9.9', platform: 'web', locale: 'de', al_id: a.id, device_id: a.id }, '10.0.0.5');
    eq(r.status, 200, 'status');
    eq(JSON.stringify(await r.json()), '{"ok":true}', 'answer');
    eq(received.length, 1, 'issues');
    const got = received[0];
    eq(got.method, 'POST', 'method');
    eq(got.url, `/api/v1/repos/${REPO}/issues`, 'url');
    eq(got.auth, `token ${TOKEN}`, 'auth');
    const issue = JSON.parse(got.raw);
    eq(issue.title, SUPPORT_ISSUE_TITLE, 'title');
    truthy(issue.body.startsWith(`\`\`\`\`text\n${text}\n\`\`\`\`\n`), 'text not fenced first');
    truthy(issue.body.includes('App: 9.9.9 · Plattform: web · Sprache: de'), 'meta missing');
    truthy(!got.raw.includes(a.id), 'the device id reached Forgejo');
    truthy(!got.raw.includes(tokens[a.id]), 'the session token reached Forgejo');
  });

  await check('the device brake: 3 per window, the 4th is 429 and makes no issue', async () => {
    const before = received.length; // 1 from above
    for (let i = 0; i < 2; i++) eq((await send(a, { text: `n${i}` }, `10.0.1.${i}`)).status, 200, `message ${i + 2}`);
    const r = await send(a, { text: 'zu viel' }, '10.0.1.9');
    eq(r.status, 429, 'status');
    eq(received.length, before + 2, 'issues');
  });

  await check('a Forgejo failure → 502 and the slot comes back', async () => {
    forgejoStatus = 500;
    for (let i = 0; i < 4; i++) {
      const r = await send(b, { text: `f${i}` }, `10.0.2.${i}`);
      eq(r.status, 502, `failed attempt ${i + 1}`);
    }
    forgejoStatus = 201;
    const r = await send(b, { text: 'jetzt' }, '10.0.2.9');
    eq(r.status, 200, 'after the outage the device still has its slots');
  });

  await check('the address brake bites after 10 per hour', async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await send(null, { text: 'x' }, '10.0.9.9')).status;
    eq(last, 429, 'eleventh from one address');
  });

  await check('every old /support* path still answers 410', async () => {
    for (const [method, path] of [['POST', '/support'], ['POST', '/support/open'], ['GET', '/support/x'], ['GET', '/support/message']]) {
      const r = await fetch(`${BASE}${path}`, { method });
      eq(r.status, 410, `${method} ${path}`);
    }
  });
} catch (err) {
  fail++;
  console.error(`✗ run aborted — ${err?.message || err}`);
  console.error(out.join('').slice(-3000));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  forgejo.close();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
