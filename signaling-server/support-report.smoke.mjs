// 3375bi — „Melden": `POST /support/report` (card 0.1.104).
//
// Against a REAL server with a throwaway database and a fake Forgejo. What must hold:
//   * no proven identity → 401, nothing reaches Forgejo;
//   * nothing is required: an empty report (target only) is a report → one
//     issue „Meldung" with a ticket;
//   * the issue names what was reported, the reasons, the note and every message
//     with sender, sender's AL-ID (resolved by the server from the device id)
//     and time to the second; the reporter's AL-ID from the session; no
//     reporter device id anywhere; a body field claiming an AL-ID is ignored;
//   * the media zip travels as ONE attachment `meldung-medien.zip`, byte for
//     byte; a non-zip is refused before any issue exists;
//   * a wrong reason or target refuses with its code;
//   * a report counts apart from support requests: three support requests a day
//     do not stop a report, and the ticket row carries kind 'report';
//   * a retry with the same `x-support-request` makes no second issue;
//   * 3375bk: `/support/report-proof` confirms a fingerprint the device signed
//     (first time wins, a wrong signature is refused), and a report carrying it
//     says „Echtheit: unverändert seit …" when what arrived builds the same
//     fingerprint, „weicht … ab" when not.
import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { REPORT_ISSUE_TITLE, REPORT_MEDIA_NAME, readReportPayload, reportText, reportProofSignedString, zipEntryHashes, reportFingerprint } from './report-intake.js';
import { createHash, webcrypto } from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('support-report-smoke.db');
const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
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

const issues = [];
const assets = [];
const forgejo = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const buf = Buffer.concat(chunks);
    if (req.url.includes('/assets')) {
      assets.push({ url: req.url, buf });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    issues.push({ ...JSON.parse(buf.toString('utf8')), _url: req.url });
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ number: issues.length }));
  });
});
await new Promise((r) => forgejo.listen(FORGEJO_PORT, '127.0.0.1', r));

// A stored zip with one file — what the app packs (report-zip.ts).
function tinyZip() {
  const name = Buffer.from('medien/1.jpg');
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0);
  return Buffer.concat([local, name, data, end]);
}

await check('pure: nothing is required, wrong forms are refused', async () => {
  truthy(readReportPayload({ target: { kind: 'person' } }).ok, 'target only');
  eq(readReportPayload({}).error, 'invalid_target', 'no target');
  eq(readReportPayload({ target: { kind: 'x' } }).error, 'invalid_target', 'wrong kind');
  eq(readReportPayload({ target: { kind: 'person' }, reasons: ['nope'] }).error, 'invalid_reasons', 'wrong reason');
  eq(readReportPayload({ target: { kind: 'person' }, media: Buffer.from('not a zip at all, sorry!').toString('base64') }).error, 'attachment_type', 'non-zip');
  const t = reportText(readReportPayload({ target: { kind: 'message', name: 'Bob' }, messages: [{ at: 0, text: 'hi' }] }).value, () => null);
  truthy(t.includes('[1970-01-01 00:00:00]'), `time to the second: ${t}`);
});

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    FORGEJO_BASE: `http://127.0.0.1:${FORGEJO_PORT}`,
    SUPPORT_INTAKE_REPO: 'Aregoland/support-intake',
    SUPPORT_INTAKE_TOKEN: 'report-smoke-token',
    SUPPORT_REPLY_TOKEN: 'report-smoke-reply',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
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
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const tokens = {};
  const alIds = {};
  const bring = async (who) => {
    sockets.push(await online(TEST_PORT, who, { onAuthOk: (m) => { tokens[who.id] = m.session_token ?? null; alIds[who.id] = m.al_id ?? null; } }));
    truthy(tokens[who.id] && alIds[who.id], `no session/AL-ID for ${who.id}`);
  };
  const me = await makeIdentity();
  const bad = await makeIdentity();
  await bring(me);
  await bring(bad);
  let ip = 1;
  const send = (path, who, body, requestId) => fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'x-real-ip': `10.9.0.${ip++}`,
      ...(who ? { 'x-session-token': tokens[who.id] } : {}),
      ...(requestId ? { 'x-support-request': requestId } : {}),
    },
    body: JSON.stringify(body),
  });

  await check('no proven identity → 401, nothing at Forgejo', async () => {
    const r = await send('/support/report', null, { target: { kind: 'person' } });
    eq(r.status, 401, 'status');
    eq(issues.length, 0, 'issues');
  });

  await check('an empty report is a report: one issue „Meldung" with a ticket', async () => {
    const r = await send('/support/report', me, { target: { kind: 'group', name: 'Klasse 5b' } });
    const j = await r.json();
    eq(r.status, 200, `status ${JSON.stringify(j)}`);
    truthy(/^[0-9a-f]{32}$/.test(j.ticket), 'ticket');
    eq(issues.length, 1, 'issues');
    eq(issues[0].title, REPORT_ISSUE_TITLE, 'title');
    truthy(issues[0].body.includes('Gemeldet: Gruppe — Klasse 5b') && issues[0].body.includes('Gründe: keine angegeben'), issues[0].body);
  });

  const zip = tinyZip();
  const rid = 'ab'.repeat(16);
  await check('a full report: names, AL-IDs from the server, times, reasons, note, zip byte for byte', async () => {
    const before = issues.length;
    const r = await send('/support/report', me, {
      target: { kind: 'message', name: 'Bob', deviceId: bad.id, alId: 'AL-FAKE-1' },
      reasons: ['insult', 'threat', 'insult'],
      note: 'Er schreibt das jeden Tag.',
      messages: [
        { at: Date.UTC(2026, 9, 17, 18, 3, 12), name: 'Bob', deviceId: bad.id, text: 'Du bist dumm', reported: true },
        { at: Date.UTC(2026, 9, 17, 18, 2, 0), mine: true, text: 'Lass mich' },
        { at: Date.UTC(2026, 9, 17, 18, 1, 0), name: 'Bob', deviceId: bad.id, kind: 'photo', file: 'medien/1.jpg' },
      ],
      media: zip.toString('base64'),
      version: '0.0.1', platform: 'ios', locale: 'de',
    }, rid);
    const j = await r.json();
    eq(r.status, 200, `status ${JSON.stringify(j)}`);
    eq(issues.length, before + 1, 'one issue');
    const body = issues.at(-1).body;
    truthy(body.includes(`Gemeldet: Nachricht — Bob (AL-ID ${alIds[bad.id]})`), `reported AL-ID: ${body}`);
    truthy(!body.includes('AL-FAKE-1'), 'a body AL-ID was taken');
    truthy(body.includes('Gründe: Beleidigung oder Belästigung, Drohung oder Gefahr'), 'reasons once each');
    truthy(body.includes('[2026-10-17 18:03:12] Bob') && body.includes('← gemeldet'), 'time to the second, marked');
    truthy(body.includes('Meldende Person:'), 'own message');
    truthy(body.includes('[Foto: medien/1.jpg im Anhang]'), 'media named');
    truthy(body.includes(`AL-ID: ${alIds[me.id]}`) && body.includes(`Anhänge: 1 (${REPORT_MEDIA_NAME})`), 'footer');
    truthy(!body.includes(me.id), 'reporter device id in the issue');
    eq(assets.length, 1, 'one attachment');
    truthy(assets[0].url.includes(`name=${REPORT_MEDIA_NAME}`) && assets[0].buf.includes(zip), 'the zip byte for byte');
  });

  await check('a retry with the same request id makes no second issue', async () => {
    const before = issues.length;
    const r = await send('/support/report', me, { target: { kind: 'person' } }, rid);
    eq(r.status, 200, 'status');
    eq(issues.length, before, 'issues');
  });

  await check('a non-zip and a wrong reason are refused before any issue', async () => {
    const before = issues.length;
    const r1 = await send('/support/report', me, { target: { kind: 'person' }, media: Buffer.from('#!/bin/sh\necho hi, this is no zip').toString('base64') });
    eq((await r1.json()).error, 'attachment_type', 'non-zip');
    const r2 = await send('/support/report', me, { target: { kind: 'person' }, reasons: ['nope'] });
    eq((await r2.json()).error, 'invalid_reasons', 'reason');
    eq(issues.length, before, 'no issue');
  });

  await check('reports count apart from support requests; the row says kind report', async () => {
    for (let i = 0; i < 3; i++) {
      const r = await send('/support/message', me, { text: `Frage ${i}` });
      eq(r.status, 200, `support ${i}`);
    }
    eq((await send('/support/message', me, { text: 'vierte' })).status, 429, 'support cap');
    const r = await send('/support/report', me, { target: { kind: 'person', name: 'X' } });
    eq(r.status, 200, 'a report after the support cap');
    const db = new Database(TEST_DB, { readonly: true });
    try {
      const kinds = db.prepare(`SELECT kind, COUNT(*) AS n FROM support_tickets GROUP BY kind ORDER BY kind`).all();
      eq(JSON.stringify(kinds), JSON.stringify([{ kind: null, n: 3 }, { kind: 'report', n: 3 }]), 'rows');
    } finally { db.close(); }
  });

  await check('3375bk: a signed fingerprint is confirmed once; a wrong signature is refused', async () => {
    const fp = 'ef'.repeat(32);
    const sig = async (data) => Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.priv, new TextEncoder().encode(data))).toString('base64');
    const bad = await send('/support/report-proof', me, { fingerprint: fp, signature: await sig('something else') });
    eq(bad.status, 403, 'wrong signature');
    const r1 = await send('/support/report-proof', me, { fingerprint: fp, signature: await sig(reportProofSignedString(me.id, fp)), public_key_jwk: me.jwk });
    const j1 = await r1.json();
    eq(r1.status, 200, `confirmed ${JSON.stringify(j1)}`);
    eq(j1.alId, alIds[me.id], 'for the caller\'s AL-ID');
    await new Promise((r) => setTimeout(r, 20));
    const j2 = await (await send('/support/report-proof', me, { fingerprint: fp, signature: await sig(reportProofSignedString(me.id, fp)), public_key_jwk: me.jwk })).json();
    eq(j2.confirmedAt, j1.confirmedAt, 'the first time stands');
  });

  await check('3375bk: the issue says whether what arrived is the confirmed report', async () => {
    const sig = async (data) => Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.priv, new TextEncoder().encode(data))).toString('base64');
    const body = {
      target: { kind: 'person', name: 'Bob', deviceId: bad.id }, reasons: ['spam'], note: 'n',
      messages: [{ at: 1000, name: 'Bob', deviceId: bad.id, kind: 'photo', file: 'medien/1.jpg' }],
      media: tinyZip().toString('base64'),
    };
    const read = readReportPayload(body).value;
    const fp = reportFingerprint(read, zipEntryHashes(read.media, createHash), createHash);
    eq((await send('/support/report-proof', me, { fingerprint: fp, signature: await sig(reportProofSignedString(me.id, fp)), public_key_jwk: me.jwk })).status, 200, 'confirmed');
    await send('/support/report', me, { ...body, proof: fp });
    truthy(/^Echtheit: unverändert seit \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC — bestätigt für AL-ID /m.test(issues.at(-1).body), issues.at(-1).body);
    await send('/support/report', me, { ...body, note: 'geändert', proof: fp });
    truthy(issues.at(-1).body.includes('Echtheit: weicht vom gespeicherten Stand ab'), issues.at(-1).body);
    await send('/support/report', me, { ...body });
    truthy(!issues.at(-1).body.includes('Echtheit'), 'no fingerprint, no line');
    // 3384g: the same messages, confirmed first by another person — not the reporter's confirmation.
    const other = { ...body, note: 'gleich, anderer Mensch' };
    const readO = readReportPayload(other).value;
    const fpO = reportFingerprint(readO, zipEntryHashes(readO.media, createHash), createHash);
    const sigBad = async (data) => Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, bad.priv, new TextEncoder().encode(data))).toString('base64');
    eq((await send('/support/report-proof', bad, { fingerprint: fpO, signature: await sigBad(reportProofSignedString(bad.id, fpO)), public_key_jwk: bad.jwk })).status, 200, 'confirmed for the other');
    await send('/support/report', me, { ...other, proof: fpO });
    truthy(issues.at(-1).body.includes(`aber bestätigt für eine andere AL-ID (${alIds[bad.id]}), nicht für die meldende`), issues.at(-1).body);
  });

  await check('3384: a change of a sent report goes on the same issue, once per change, only for its own reporter', async () => {
    const body = {
      target: { kind: 'person', name: 'Me', deviceId: me.id }, reasons: ['spam'], note: 'erst',
      messages: [{ at: 1000, name: 'Me', deviceId: me.id, kind: 'photo', file: 'medien/1.jpg' }, { at: 2000, name: 'Me', deviceId: me.id, kind: 'text', text: 'hallo' }],
      media: tinyZip().toString('base64'),
    };
    const r = await send('/support/report', bad, body, 'f'.repeat(32));
    eq(r.status, 200, 'the report');
    const { ticket, issue } = await r.json();
    const amend = { ticket, target: body.target, reasons: ['spam', 'threat'], note: 'jetzt mehr', messages: [{ at: 1000, name: 'Me', deviceId: me.id, kind: 'photo' }] };
    const before = issues.length;
    eq((await send('/support/report-amend', bad, amend, '1'.repeat(32))).status, 200, 'the change');
    eq(issues.length, before + 1, 'one comment');
    const c = issues.at(-1);
    truthy(c._url.endsWith(`/issues/${issue}/comments`), `on the report's issue: ${c._url}`);
    truthy(c.body.includes('Ergänzung der meldenden Person') && c.body.includes('Drohung') && c.body.includes('jetzt mehr'), c.body);
    truthy(c.body.includes('[Foto — liegt im Anhang der Meldung]') && !c.body.includes('hallo'), c.body);
    truthy(c.body.includes(`Ticket: ${ticket}`), 'the ticket line');
    eq((await send('/support/report-amend', bad, amend, '1'.repeat(32))).status, 200, 'the same change again');
    eq(issues.length, before + 1, 'a retry writes no second comment');
    eq((await send('/support/report-amend', me, amend, '2'.repeat(32))).status, 404, 'another person\'s report');
    eq((await send('/support/report-amend', bad, { ...amend, ticket: 'e'.repeat(32) }, '3'.repeat(32))).status, 404, 'an unknown ticket');
    eq((await send('/support/report-amend', bad, { ...amend, media: tinyZip().toString('base64') }, '4'.repeat(32))).status, 400, 'no media with a change');
    eq((await send('/support/report-amend', null, amend, '5'.repeat(32))).status, 401, 'no session');
    eq(issues.length, before + 1, 'no refusal wrote anything');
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
