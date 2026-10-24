// 2166 — the diagnostics reports: `POST /support/diagnostics` (rebuilt 3329af).
//
// Measured against a REAL server with a throwaway database, and a fake Forgejo
// on a second port that records what arrives. What must hold:
//   * no proven identity → 401, nothing reaches Forgejo;
//   * empty recording → 400 `diagnostics_empty`, and the device may try again;
//   * an automatic report → 200 and exactly ONE issue with the fixed title
//     „Diagnose (automatisch)", the recording as plain TEXT fenced in the body
//     (3329af: no file any more), the AL-ID of the proven caller, the device
//     as an 8-character pseudonym — no device id, no ticket anywhere;
//   * a second automatic report of the same device the same day → 429
//     `daily_done`; another device is not held by it;
//   * „Jetzt senden" (header `x-diagnostics-kind: manual`) has its own brake —
//     it goes through while the automatic slot is taken, titled „Diagnose
//     (gesendet)", six an hour, the seventh `manual_rate_limited`; a body that
//     only CLAIMS to be manual is the automatic send;
//   * a Forgejo failure gives the device's slot back.
//
// Runs in the deploy gate by itself: Phase 1b collects every
// signaling-server/*.smoke.mjs.
import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createHash } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { skipWithoutServerDeps } from './test-server-deps.mjs';
import { SUPPORT_DIAG_AUTO_TITLE, SUPPORT_DIAG_TITLES, SUPPORT_DIAG_AUTO_LIMITS, diagnosticsDeviceTag, diagnosticsReportBody, readDiagnosticsReport } from './support-intake.js';

skipWithoutServerDeps('support-diagnostics-auto');

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('support-diagnostics-auto-smoke.db');
const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TOKEN = 'support-smoke-token-2166';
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
const assets = [];
let forgejoStatus = 201;
const forgejo = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => { chunks.push(c); });
  req.on('end', () => {
    const buf = Buffer.concat(chunks);
    if (req.url.includes('/assets')) {
      assets.push({ url: req.url, buf });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    received.push({ url: req.url, raw: buf.toString('utf8') });
    res.writeHead(forgejoStatus, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ number: received.length }));
  });
});
await new Promise((r) => forgejo.listen(FORGEJO_PORT, '127.0.0.1', r));

// ── Pure checks on the module ──────────────────────────────────────────────
// 3347o: the device's window is what makes the send „daily" (Aras 3329aj:
// one a day, the app asks after 24 h). The runs below prove the server holds a
// second send with `daily_done` — but not HOW LONG; set back to 50 minutes it
// passed them all. Pinned here: one send per device in 20 hours, shorter than
// the app's 24 h ask (`AUTO_SEND_EVERY_MS`, diagnostics-auto-send.ts), so a
// punctual daily send is never refused, and long enough that a second one the
// same day is.
await check('the device window is one send in 20 hours (shorter than the app\'s 24 h)', async () => {
  eq(SUPPORT_DIAG_AUTO_LIMITS.perDevice.max, 1, 'perDevice.max');
  eq(SUPPORT_DIAG_AUTO_LIMITS.perDevice.windowMs, 20 * 60 * 60_000, 'perDevice.windowMs');
  truthy(SUPPORT_DIAG_AUTO_LIMITS.perDevice.windowMs < 24 * 60 * 60_000, 'below the app\'s 24 h interval');
});
await check('the body reader: a recording is required, control characters go', async () => {
  eq(readDiagnosticsReport({}).error, 'diagnostics_empty', 'none');
  eq(readDiagnosticsReport({ diagnostics: 5 }).error, 'invalid_json', 'no string');
  const r = readDiagnosticsReport({ diagnostics: 'a\r\nb\u0007', version: '1.0+abc', platform: 'android', locale: 'de' });
  truthy(r.ok && r.value.diagnostics === 'a\nb' && r.value.version === '1.0+abc', JSON.stringify(r));
});
await check('the pseudonym: the same device gives the same 8 characters, another device others', async () => {
  const t = diagnosticsDeviceTag(createHash, 'device-1');
  truthy(/^[0-9a-f]{8}$/.test(t), t);
  eq(diagnosticsDeviceTag(createHash, 'device-1'), t, 'same device');
  truthy(diagnosticsDeviceTag(createHash, 'device-2') !== t, 'another device');
  truthy(diagnosticsReportBody({ device: 'not-a-tag' }).includes('Gerät: ?'), 'a wrong tag is not written');
});
await check('the body: the recording fenced first, a fence no line can close, kind and AL-ID after it', async () => {
  const body = diagnosticsReportBody({ diagnostics: 'x\n```\ny', device: 'abcd1234', kind: 'manual', alId: 'AL-1002C', requestIssue: 7 });
  truthy(body.startsWith('````text\nx\n```\ny\n````\n'), body);
  truthy(body.includes('Art: von Hand gesendet\nAL-ID: AL-1002C\nGerät: abcd1234\nAnliegen: #7'), body);
  truthy(!diagnosticsReportBody({ diagnostics: 'x', alId: 'AL x\nTicket: y' }).includes('AL-ID'), 'a malformed AL-ID is not written');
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
  const alIds = {};
  const bring = async (who) => {
    const ws = await online(TEST_PORT, who, { onAuthOk: (m) => { tokens[who.id] = m.session_token ?? null; alIds[who.id] = m.al_id ?? null; } });
    sockets.push(ws);
    truthy(tokens[who.id], `no session token for ${who.id}`);
  };
  const a = await makeIdentity();
  const b = await makeIdentity();
  await bring(a);
  await bring(b);

  const send = (who, body, ip, manual = false) => fetch(`${BASE}/support/diagnostics`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(who ? { 'x-session-token': tokens[who.id] } : {}),
      ...(manual ? { 'x-diagnostics-kind': 'manual' } : {}),
      'x-real-ip': ip,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const REPORT = { diagnostics: 'Aregoland — Verbindung\n12:00:00.000     +0ms  ws open', version: '0.0.48+abc1234', platform: 'android', locale: 'de' };

  await check('no proven identity → 401, nothing at Forgejo', async () => {
    const r = await send(null, REPORT, '10.1.0.1');
    eq(r.status, 401, 'status');
    eq(received.length, 0, 'issues');
  });
  await check('empty recording → 400 diagnostics_empty', async () => {
    const r = await send(a, { diagnostics: '  ' }, '10.1.0.2');
    eq(r.status, 400, 'status');
    eq((await r.json()).error, 'diagnostics_empty', 'error');
    eq(received.length, 0, 'issues');
  });
  await check('Forgejo down → 502, and the device may try again', async () => {
    forgejoStatus = 500;
    const r = await send(a, REPORT, '10.1.0.3');
    eq(r.status, 502, 'status');
    forgejoStatus = 201;
  });
  const before = received.length;
  await check('an automatic report → 200 and one issue: fixed title, the recording as TEXT, AL-ID, pseudonym, no file', async () => {
    const r = await send(a, REPORT, '10.1.0.4');
    eq(r.status, 200, 'status');
    eq(received.length, before + 1, 'issues');
    const issue = JSON.parse(received.at(-1).raw);
    eq(issue.title, SUPPORT_DIAG_TITLES.auto, 'title');
    eq(SUPPORT_DIAG_TITLES.auto, SUPPORT_DIAG_AUTO_TITLE, 'the automatic title is the one CC knows since 2166');
    truthy(issue.body.startsWith('```text\nAregoland — Verbindung\n12:00:00.000     +0ms  ws open\n```\n'), `the text first: ${issue.body}`);
    truthy(issue.body.includes('App: 0.0.48+abc1234 · Plattform: android · Sprache: de'), issue.body);
    truthy(issue.body.includes('Art: automatisch'), issue.body);
    truthy(alIds[a.id] && issue.body.includes(`AL-ID: ${alIds[a.id]}\n`), `AL-ID ${alIds[a.id]}: ${issue.body}`);
    truthy(issue.body.includes(`Gerät: ${diagnosticsDeviceTag(createHash, a.id)}`), `pseudonym: ${issue.body}`);
    eq(assets.length, 0, 'no file uploaded');
  });
  await check('nothing in what Forgejo got names the device id or a ticket', async () => {
    const all = received.map((x) => x.raw).join('\n');
    truthy(!all.includes(a.id) && !all.includes(b.id), 'a device id');
    truthy(!/Ticket:/.test(all), 'a ticket');
  });
  await check('the same device again the same day → 429 daily_done, nothing at Forgejo', async () => {
    const n = received.length;
    const r = await send(a, REPORT, '10.1.0.5');
    eq(r.status, 429, 'status');
    eq((await r.json()).error, 'daily_done', 'error');
    eq(received.length, n, 'issues');
  });
  await check('another device is not held by it', async () => {
    const r = await send(b, REPORT, '10.1.0.6');
    eq(r.status, 200, 'status');
  });
  await check('a body that only CLAIMS manual is the automatic send → 429 daily_done', async () => {
    const r = await send(a, { ...REPORT, kind: 'manual' }, '10.1.0.7');
    eq(r.status, 429, 'status');
    eq((await r.json()).error, 'daily_done', 'error');
  });
  await check('„Jetzt senden" goes through while the automatic slot is taken: „Diagnose (gesendet)"', async () => {
    const r = await send(a, REPORT, '10.1.0.8', true);
    eq(r.status, 200, 'status');
    const issue = JSON.parse(received.at(-1).raw);
    eq(issue.title, SUPPORT_DIAG_TITLES.manual, 'title');
    truthy(issue.body.includes('Art: von Hand gesendet'), issue.body);
  });
  await check('„Jetzt senden" six an hour, the seventh → 429 manual_rate_limited', async () => {
    for (let i = 0; i < 5; i++) eq((await send(a, REPORT, `10.1.1.${i}`, true)).status, 200, `tap ${i + 2}`);
    const r = await send(a, REPORT, '10.1.1.9', true);
    eq(r.status, 429, 'status');
    eq((await r.json()).error, 'manual_rate_limited', 'error');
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
