// 3395g — the dev stub for the support intake (support-intake-stub.js).
//
// What must hold:
//   * it is on ONLY on INSTANCE_ID=dev without a token (off with
//     SUPPORT_INTAKE_STUB=0), or in a check run without INSTANCE_ID with
//     SUPPORT_INTAKE_STUB=1 — never on live (INSTANCE_ID=prod), never beside a
//     real SUPPORT_INTAKE_TOKEN, whatever SUPPORT_INTAKE_STUB says;
//   * the intake's own calls (issue, upload, read, comment, close) get the
//     answers Forgejo gives;
//   * a real server with the stub answers /support/message, /support/report,
//     /support/followup (it waits for an answer, which never comes) and
//     /support/done like live, and NOTHING reaches the
//     network (a listening Forgejo at FORGEJO_BASE sees zero requests);
//   * without the stub (no token, no switch) it still answers 503.
import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { STUB_TOKEN, createSupportIntakeStub, supportIntakeStubOn } from './support-intake-stub.js';
import { closeSupportIssue, createSupportComment, createSupportIssue, issueCarriesTicket } from './support-intake.js';
import { anhangHochladen } from './support-attachment.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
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

await check('on only on dev without a token, or in a check run with SUPPORT_INTAKE_STUB=1 — never on live', async () => {
  const table = [
    [{ INSTANCE_ID: 'dev' }, true],
    [{ INSTANCE_ID: 'dev', SUPPORT_INTAKE_STUB: '1' }, true],
    [{ INSTANCE_ID: 'dev', SUPPORT_INTAKE_STUB: '0' }, false],
    [{ INSTANCE_ID: 'dev', SUPPORT_INTAKE_TOKEN: 't' }, false],
    [{ INSTANCE_ID: 'dev', SUPPORT_INTAKE_TOKEN: 't', SUPPORT_INTAKE_STUB: '1' }, false],
    [{ INSTANCE_ID: 'prod' }, false],
    [{ INSTANCE_ID: 'prod', SUPPORT_INTAKE_STUB: '1' }, false],
    [{ INSTANCE_ID: 'prod', SUPPORT_INTAKE_STUB: '1', NODE_ENV: 'test' }, false],
    [{ INSTANCE_ID: 'prod', SUPPORT_INTAKE_TOKEN: 't', SUPPORT_INTAKE_STUB: '1' }, false],
    [{ SUPPORT_INTAKE_STUB: '1' }, false],
    [{ NODE_ENV: 'test' }, false],
    [{ NODE_ENV: 'test', SUPPORT_INTAKE_STUB: '1' }, true],
    [{ NODE_ENV: 'test', SUPPORT_INTAKE_STUB: '1', SUPPORT_INTAKE_TOKEN: 't' }, false],
    [{}, false],
  ];
  for (const [env, want] of table) eq(supportIntakeStubOn(env), want, JSON.stringify(env));
});

await check('the intake calls get Forgejo\'s answers from the stub', async () => {
  const lines = [];
  const fetchFn = createSupportIntakeStub({ log: (l) => lines.push(l) });
  const at = { base: 'https://forgejo.invalid', repo: 'Aregoland/support-intake', token: STUB_TOKEN, fetchFn };
  const made = await createSupportIssue({ ...at, title: 'Meldung', body: 'x\nTicket: ' + 'ab'.repeat(16) + '\nAL-ID: AL-GEHEIM-1\n' });
  truthy(made.ok && made.number === 1, JSON.stringify(made));
  eq(await issueCarriesTicket({ ...at, issue: 1, ticket: 'ab'.repeat(16), requireOpen: true }), true, 'carries');
  eq(await issueCarriesTicket({ ...at, issue: 1, ticket: 'cd'.repeat(16) }), false, 'other ticket');
  eq(await issueCarriesTicket({ ...at, issue: 9, ticket: 'ab'.repeat(16), missing: 'gone' }), 'gone', 'unknown issue');
  truthy((await anhangHochladen({ ...at, issue: 1, buf: Buffer.from('PK'), mime: 'application/zip', name: 'meldung-medien.zip' })).ok, 'upload');
  truthy((await createSupportComment({ ...at, issue: 1, body: 'n' })).ok, 'comment');
  truthy((await closeSupportIssue({ ...at, issue: 1 })).ok, 'close');
  eq(await issueCarriesTicket({ ...at, issue: 1, ticket: 'ab'.repeat(16), requireOpen: true }), false, 'closed takes no follow-up');
  truthy(lines.length === 1 && lines[0].includes('#1') && !lines.join().includes('AL-GEHEIM'), `log: ${lines}`);
});

// A Forgejo that must never be asked.
const hits = [];
const FORGEJO_PORT = await smokePort();
const forgejo = createServer((req, res) => { hits.push(req.url); res.writeHead(201, { 'Content-Type': 'application/json' }); res.end('{"number":77}'); });
await new Promise((r) => forgejo.listen(FORGEJO_PORT, '127.0.0.1', r));

async function withServer(name, extraEnv, fn) {
  const db = smokeDbPath(`support-intake-stub-${name}.db`);
  for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  const port = await smokePort();
  const env = { ...process.env, DB_PATH: db, PORT: String(port), NODE_ENV: 'test', S3_BUCKET: '', FORGEJO_BASE: `http://127.0.0.1:${FORGEJO_PORT}`, ...extraEnv };
  delete env.SUPPORT_INTAKE_TOKEN; delete env.INSTANCE_ID;
  if (extraEnv.SUPPORT_INTAKE_STUB === undefined) delete env.SUPPORT_INTAKE_STUB;
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  child.stdout.on('data', (b) => out.push(b.toString()));
  child.stderr.on('data', (b) => out.push(b.toString()));
  let exited = null;
  child.on('exit', (code) => { exited = { code }; });
  const sockets = [];
  try {
    const deadline = Date.now() + 15_000;
    for (;;) {
      if (exited) throw new Error(`server ended at start (code=${exited.code})`);
      if (Date.now() > deadline) throw new Error('server not ready');
      try { const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    const me = await makeIdentity();
    let token = null;
    sockets.push(await online(port, me, { onAuthOk: (m) => { token = m.session_token ?? null; } }));
    truthy(token, 'no session');
    let ip = 1;
    const send = (path, body, requestId) => fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-real-ip': `10.8.0.${ip++}`, 'x-session-token': token, ...(requestId ? { 'x-support-request': requestId } : {}) },
      body: JSON.stringify(body),
    });
    await fn(send, out);
  } catch (err) {
    fail++;
    console.error(`✗ ${name}: run aborted — ${err?.message || err}`);
    console.error(out.join('').slice(-3000));
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGTERM');
    for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  }
}

await withServer('on', { SUPPORT_INTAKE_STUB: '1' }, async (send, out) => {
  await check('stub on: a request is taken like on live, Forgejo never asked', async () => {
    const r = await send('/support/message', { text: 'Prüf-Anliegen (Test)', version: '0.0.1', platform: 'web', locale: 'de' });
    const j = await r.json();
    eq(r.status, 200, `status ${JSON.stringify(j)}`);
    truthy(/^[0-9a-f]{32}$/.test(j.ticket) && Number.isInteger(j.issue), JSON.stringify(j));
    const f = await send('/support/followup', { ticket: j.ticket, issue: j.issue, text: 'Nachfrage (Test)' }, 'ef'.repeat(16));
    // A follow-up waits for an answer, as on live — none ever comes from the stub.
    eq(f.status, 409, 'followup status');
    eq((await f.json()).error, 'followup_waiting', 'followup error');
    const d = await send('/support/done', { ticket: j.ticket, issue: j.issue });
    eq(d.status, 200, `done ${await d.text()}`);
    eq(hits.length, 0, `Forgejo hits ${hits}`);
  });
  await check('stub on: a report is taken like on live, Forgejo never asked', async () => {
    const r = await send('/support/report', { target: { kind: 'group', name: 'Klasse 5b' }, reasons: ['insult'] });
    const j = await r.json();
    eq(r.status, 200, `status ${JSON.stringify(j)}`);
    truthy(/^[0-9a-f]{32}$/.test(j.ticket), 'ticket');
    eq(hits.length, 0, `Forgejo hits ${hits}`);
    truthy(out.join('').includes('dev stub for the support intake'), 'start line says the stub is on');
  });
});

await withServer('off', {}, async (send) => {
  await check('no token, no switch: still 503 support_not_configured, Forgejo never asked', async () => {
    const r = await send('/support/report', { target: { kind: 'person' } });
    eq(r.status, 503, 'status');
    eq((await r.json()).error, 'support_not_configured', 'error');
    eq(hits.length, 0, `Forgejo hits ${hits}`);
  });
});

forgejo.close();
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
