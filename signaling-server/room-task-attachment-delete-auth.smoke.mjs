// Smoke for 208c (Audit 6.34c) + 2945j — who may mint, read and delete
// room-task attachment blobs (/room-task-attachments/*).
//
// 208c: the delete right is bound to the uploader (room_task_attachment_owners).
// 2945j (audit 2912 / 2944): the route trusted a bare `x-aregoland-id` header,
// checked the s3Key only by prefix, and upload-url handed out a PUT for a key
// already bound to another member (overwrite of his proof photo). Now:
//   A1  a bare header (no session token, no signature) is refused (401)
//   A2  a signed member mints; another member gets 409 for the same key; the
//       uploader may fetch it again (retry)
//   A3  a proven non-member (and a banned member) gets 403 at upload/download
//   A4  the key shape is checked as a whole (400 for `..`, extra segments)
//   A5  a signature over another key does not carry (401)
//   A6  the session token from the WS login is a proof on its own
//   A7  delete: only the uploader; an unbound legacy blob only for a member
//   A8  3402: the task's creator the uploader named deletes too (removing the
//       task) — a member who is neither still cannot, and a named creator
//       outside the house cannot either
//
// A tiny mock S3 answers the DeleteObject calls (204); presigning is local.
//
// Run: node signaling-server/room-task-attachment-delete-auth.smoke.mjs

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { banInDb } from './test-space-ban.mjs';
import {
  gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('rta-delete-auth-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const TEST_PORT = await smokePort();
const MOCK_S3_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const mockS3 = createServer((_req, res) => { res.writeHead(204); res.end(); });
await new Promise((r) => mockS3.listen(MOCK_S3_PORT, '127.0.0.1', r));

const gruender = await makeIdentity();
const alice = await makeIdentity();   // member, uploader
const bob = await makeIdentity();     // member, knows the key from the sync
const fremd = await makeIdentity();   // proven, not a member
const gebannt = await makeIdentity(); // member, banned
const alle = [gruender, alice, bob, fremd, gebannt];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_ENDPOINT = `http://127.0.0.1:${MOCK_S3_PORT}`;
process.env.S3_REGION = 'eu-central';
process.env.S3_ACCESS_KEY = 'test';
process.env.S3_SECRET_KEY = 'test';
process.env.S3_BUCKET = 'test';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries(alle.map((x) => [x.id, 18])));

await import('./server.js');
const { openDb } = await import('./db.js');
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server not listening — smoke aborted.'); process.exit(1); }
}
const db = openDb(TEST_DB);

const tokens = new Map();
const leitungen = [];
for (const wer of alle) {
  leitungen.push(await online(TEST_PORT, wer, { onAuthOk: (m) => tokens.set(wer.id, m.session_token) }));
}
const HAUS = gebundeneHausKennung(gruender.id, '2945j-rta');
await verankereHaus(BASE, HAUS, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk });
await publiziereAnwesenheitsListe(BASE, HAUS, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk },
  [alice.id, bob.id, gebannt.id]);
banInDb(db, { id: 'ban-2945j', spaceId: HAUS, deviceId: gebannt.id });

async function call(action, wer, body, { sign = true, subject = null, token = false } = {}) {
  const headers = { ...JSON_H, 'X-Aregoland-Id': wer.id };
  if (token) headers['x-session-token'] = tokens.get(wer.id);
  let extra = {};
  if (sign) {
    const timestamp = Date.now();
    const subj = subject ?? (action === 'upload-url' ? `${body.spaceId}/${body.attachmentId}` : body.s3Key);
    extra = { timestamp, signature: await signiere(wer.priv, `room-task-attachment|${action}|${wer.id}|${subj}|${timestamp}`) };
  }
  const r = await fetch(`${BASE}/room-task-attachments/${action}`, {
    method: 'POST', headers, body: JSON.stringify({ ...body, ...extra }),
  });
  let data = {};
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const up = (wer, id, opts) => call('upload-url', wer, { spaceId: HAUS, attachmentId: id, mimeType: 'image/png' }, opts);
const KEY = `room-task-attachments/${HAUS}/att2945j1`;

// A1
{
  const r = await up(alice, 'att2945j1', { sign: false });
  expect(r.status === 401, `A1 bare header is refused (HTTP ${r.status})`);
  const d = await call('download-url', alice, { s3Key: KEY }, { sign: false });
  expect(d.status === 401, `A1 bare header download is refused (HTTP ${d.status})`);
}
// A2
{
  const r = await up(alice, 'att2945j1');
  expect(r.status === 200 && r.data.s3Key === KEY, `A2 signed member mints (HTTP ${r.status})`);
  const b = await up(bob, 'att2945j1');
  expect(b.status === 409 && b.data.error === 'attachment_key_taken', `A2 another member gets no PUT for the bound key (HTTP ${b.status} ${b.data.error ?? ''})`);
  const again = await up(alice, 'att2945j1');
  expect(again.status === 200, `A2 the uploader may fetch the PUT again (HTTP ${again.status})`);
}
// A3
{
  const f = await up(fremd, 'att2945jx');
  expect(f.status === 403 && f.data.error === 'not_space_member', `A3 non-member cannot mint (HTTP ${f.status})`);
  const fd = await call('download-url', fremd, { s3Key: KEY });
  expect(fd.status === 403, `A3 non-member cannot download (HTTP ${fd.status})`);
  const g = await up(gebannt, 'att2945jy');
  expect(g.status === 403, `A3 banned member cannot mint (HTTP ${g.status})`);
  const bd = await call('download-url', bob, { s3Key: KEY });
  expect(bd.status === 200 && typeof bd.data.url === 'string', `A3 member downloads (HTTP ${bd.status})`);
}
// A4
{
  const a = await call('download-url', bob, { s3Key: `room-task-attachments/${HAUS}/../x` });
  expect(a.status === 400, `A4 '..' key refused (HTTP ${a.status})`);
  const b = await call('download-url', bob, { s3Key: `room-task-attachments/${HAUS}/a/b` });
  expect(b.status === 400, `A4 extra segment refused (HTTP ${b.status})`);
  const c = await call('download-url', bob, { s3Key: `room-task-attachmentsX/${HAUS}/a` });
  expect(c.status === 400, `A4 other prefix refused (HTTP ${c.status})`);
}
// A5
{
  const r = await call('download-url', bob, { s3Key: KEY }, { subject: `room-task-attachments/${HAUS}/other` });
  expect(r.status === 401, `A5 a signature over another key does not carry (HTTP ${r.status})`);
}
// A6
{
  const r = await call('download-url', bob, { s3Key: KEY }, { sign: false, token: true });
  expect(r.status === 200, `A6 session token proves the caller (HTTP ${r.status})`);
  const f = await call('download-url', fremd, { s3Key: KEY }, { sign: false, token: true });
  expect(f.status === 403, `A6 session token of a non-member: still 403 (HTTP ${f.status})`);
}
// A7
{
  const b = await call('delete', bob, { s3Key: KEY });
  expect(b.status === 403 && b.data.error === 'not_attachment_uploader', `A7 another member cannot delete (HTTP ${b.status})`);
  const a = await call('delete', alice, { s3Key: KEY });
  expect(a.status === 200 && a.data.ok === true, `A7 the uploader deletes (HTTP ${a.status})`);
  const legacy = `room-task-attachments/${HAUS}/legacy1`;
  const f = await call('delete', fremd, { s3Key: legacy });
  expect(f.status === 403, `A7 unbound legacy blob: non-member cannot delete (HTTP ${f.status})`);
  const m = await call('delete', bob, { s3Key: legacy });
  expect(m.status === 200, `A7 unbound legacy blob: member deletes (HTTP ${m.status})`);
}
// A8
{
  const K8 = `room-task-attachments/${HAUS}/att3402c1`;
  const u = await call('upload-url', alice, { spaceId: HAUS, attachmentId: 'att3402c1', mimeType: 'image/png', taskCreatorId: gruender.id });
  expect(u.status === 200, `A8 the uploader names the task's creator at the mint (HTTP ${u.status})`);
  const b = await call('delete', bob, { s3Key: K8 });
  expect(b.status === 403, `A8 a member who is neither uploader nor creator cannot delete (HTTP ${b.status})`);
  const g = await call('delete', gruender, { s3Key: K8 });
  expect(g.status === 200 && g.data.ok === true, `A8 the task's creator deletes the proof (HTTP ${g.status})`);
  const K8f = `room-task-attachments/${HAUS}/att3402c2`;
  await call('upload-url', alice, { spaceId: HAUS, attachmentId: 'att3402c2', mimeType: 'image/png', taskCreatorId: fremd.id });
  const f = await call('delete', fremd, { s3Key: K8f });
  expect(f.status === 403, `A8 a named creator outside the house cannot delete (HTTP ${f.status})`);
}

for (const ws of leitungen) { try { ws.close(); } catch {} }
try { mockS3.close(); } catch {}
console.log(`\n${ok} ok, ${fail} failed`);
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
process.exit(fail === 0 ? 0 : 1);
