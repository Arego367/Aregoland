// Cover sheet 2945 — who an approval writes into the server's member list, and
// what an approval still checks.
//
// THE FINDING (audit, tile 6): `/join-request/respond` with `approve` appended
// the applicant to the `__call__` row whenever the approver "belonged to the
// house". The request may be addressed to ANY member, and the server knows no
// roles — so a plain guest (or a child member) could have a request addressed
// to himself, approve it, and so enlist an accomplice into the server-side
// member set that house rooms, the house call and key sharing hang on.
//
// WHAT THIS RUN PINS DOWN:
//   R1  A member's approval (admin or guest) is delivered (200) but writes
//       NOBODY into the list — it is pending until the founder publishes.
//   R2  The founder's approval writes the applicant in; so does an approval
//       from a device of the founder's account.
//   R3  A second request to ANOTHER addressee while the first is pending takes
//       the row over: the new addressee is woken, the old one can no longer
//       answer, the new one can.
//   R4  An approval is checked against the applicant's state of now: banned
//       since the request -> 403, the row stays pending, a rejection still works.
//   R5  `/space-channel-acl` with a duplicate `channel_id` is refused as a
//       whole (400) and the previous list stays standing.
//   R6  `/space-ban` checks the form of the banned id like `/soft-block`.
//
// Run: node signaling-server/join-request-respond-founder.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import {
  gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('join-request-respond-founder.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}
function aufbau(cond, label) {
  expect(cond, `SETUP ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} failed (setup failed — abort)`); process.exit(1); }
}

const gruender      = await makeIdentity();
const gruenderZweit = await makeIdentity();   // device of the founder's account, in no list
const admin         = await makeIdentity();   // member (the server cannot tell admin from guest)
const gast          = await makeIdentity();   // member
const neuA          = await makeIdentity();
const neuB          = await makeIdentity();
const neuC          = await makeIdentity();
const neuD          = await makeIdentity();
const neuE          = await makeIdentity();

const alle = [gruender, gruenderZweit, admin, gast, neuA, neuB, neuC, neuD, neuE];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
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
const HAUS = gebundeneHausKennung(gruender.id, '2945-respond');
const schluessel = (wer) => ({ privateKey: wer.priv, publicKeyJwk: wer.jwk });

const eingang = new Map();   // id -> received WS frames
const leitungen = [];
for (const wer of alle) {
  const ws = await online(TEST_PORT, wer);
  const box = [];
  ws.on('message', (roh) => { try { box.push(JSON.parse(roh.toString())); } catch {} });
  eingang.set(wer.id, box);
  leitungen.push(ws);
}
await verankereHaus(BASE, HAUS, gruender.id, schluessel(gruender));
await publiziereAnwesenheitsListe(BASE, HAUS, gruender.id, schluessel(gruender), [admin.id, gast.id]);
{
  const jetzt = new Date().toISOString();
  db.run(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
          VALUES (?, ?, 0, ?, ?)`, ['hash-gruender-2945', gruender.id, jetzt, jetzt]);
  db.run(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
          VALUES (?, ?, 0, ?, ?)`, ['hash-gruender-2945', gruenderZweit.id, jetzt, jetzt]);
}

async function anfrage(antragsteller, adressat) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      user_id: antragsteller.id, space_id: HAUS, gruender_id: adressat.id, timestamp: ts,
      signature: await signiere(antragsteller.priv, `join-request|${antragsteller.id}|${HAUS}|${adressat.id}|${ts}`),
      user_public_key_jwk: antragsteller.jwk,
    }),
  });
  return r.status;
}
async function antwort(antwortender, antragsteller, action = 'approve') {
  const ts = Date.now();
  const r = await fetch(`${BASE}/join-request/respond`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      user_id: antragsteller.id, space_id: HAUS, gruender_id: antwortender.id, action, timestamp: ts,
      signature: await signiere(antwortender.priv, `join-respond|${antwortender.id}|${antragsteller.id}|${HAUS}|${action}|${ts}`),
      gruender_public_key_jwk: antwortender.jwk,
    }),
  });
  let body = {};
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
}
function leser() {
  const z = db.exec(`SELECT reader_ids FROM space_channel_acl WHERE space_id = ? AND channel_id = '__call__'`, [HAUS]);
  return z.length && z[0].values.length ? JSON.parse(z[0].values[0][0]) : [];
}
function zeile(wer) {
  const z = db.exec(`SELECT gruender_id, status FROM join_requests WHERE user_id = ? AND space_id = ?`, [wer.id, HAUS]);
  return z.length && z[0].values.length ? { an: z[0].values[0][0], status: z[0].values[0][1] } : null;
}
async function bis(bedingung, frist = 4000) {
  const ende = Date.now() + frist;
  while (Date.now() < ende) {
    if (bedingung()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return bedingung();
}

// ══ R1 — a member's approval is pending, not a list entry ═════════════════
{
  aufbau(await anfrage(neuA, admin) === 200, 'R1: request to the admin stands');
  const a = await antwort(admin, neuA);
  expect(a.status === 200, `R1 the admin's approval is accepted and delivered (HTTP ${a.status})`);
  expect(!leser().includes(neuA.id), 'R1 the admin\'s approval writes nobody into the list');
  expect(zeile(neuA)?.status === 'answered', 'R1 the approval stays recorded as answered');

  aufbau(await anfrage(neuB, gast) === 200, 'R1: request to a guest stands');
  const g = await antwort(gast, neuB);
  expect(g.status === 200, `R1 the guest "approves" (HTTP ${g.status})`);
  expect(!leser().includes(neuB.id), 'R1 a guest cannot enlist an accomplice');
}

// ══ R2 — the founder (and his account) writes in ════════════════════════
{
  aufbau(await anfrage(neuA, gruender) === 200, 'R2: the answered row gives way to a request to the founder');
  const f = await antwort(gruender, neuA);
  expect(f.status === 200, `R2 the founder approves (HTTP ${f.status})`);
  expect(leser().includes(neuA.id), 'R2 the founder\'s approval writes the applicant in');

  aufbau(await anfrage(neuC, gruenderZweit) === 200, 'R2: request to the founder\'s second device stands');
  const z = await antwort(gruenderZweit, neuC);
  expect(z.status === 200, `R2 the founder's second device approves (HTTP ${z.status})`);
  expect(leser().includes(neuC.id), 'R2 an approval from the founder\'s account writes in');
  expect(leser().includes(admin.id) && leser().includes(gast.id), 'R2 ANCHOR: the published members are still there');
}

// ══ R3 — a second request to another addressee takes the row over ════════
{
  aufbau(await anfrage(neuD, admin) === 200, 'R3: first request (to the admin) stands');
  aufbau(zeile(neuD)?.an === admin.id, 'R3: the row is addressed to the admin');
  const seit = eingang.get(gruender.id).length;
  expect(await anfrage(neuD, gruender) === 200, 'R3 second request (to the founder) is accepted');
  expect(zeile(neuD)?.an === gruender.id && zeile(neuD)?.status === 'pending',
    'R3 the pending row is now addressed to the founder');
  expect(await bis(() => eingang.get(gruender.id).slice(seit).some((m) => m.type === 'join_request' && m.user_id === neuD.id)),
    'R3 the new addressee is notified');
  const alt = await antwort(admin, neuD);
  expect(alt.status === 403 && alt.body.error === 'no_pending_request',
    `R3 the old addressee can no longer answer (HTTP ${alt.status} ${alt.body.error ?? ''})`);
  const neu = await antwort(gruender, neuD);
  expect(neu.status === 200 && leser().includes(neuD.id), `R3 the new addressee answers (HTTP ${neu.status})`);

  // Same addressee again: the row stays as it is.
  aufbau(await anfrage(neuE, gruender) === 200, 'R3: request of E stands');
  expect(await anfrage(neuE, gruender) === 200 && zeile(neuE)?.an === gruender.id,
    'R3 a second knock at the same addressee leaves the row as it is');
}

// ══ R4 — approval re-checks the applicant ═══════════════════════════════
{
  db.run(`INSERT INTO aregoland_space_bans (id, space_id, device_id, reason, set_by, set_at, status)
          VALUES (?, ?, ?, '', ?, ?, 'active')`, ['ban-2945', HAUS, neuE.id, gruender.id, new Date().toISOString()]);
  const b = await antwort(gruender, neuE);
  expect(b.status === 403 && b.body.error === 'space_banned', `R4 approving a since-banned applicant is refused (HTTP ${b.status} ${b.body.error ?? ''})`);
  expect(zeile(neuE)?.status === 'pending', 'R4 the refused approval leaves the row pending');
  expect(!leser().includes(neuE.id), 'R4 the banned applicant is not in the list');
  const r = await antwort(gruender, neuE, 'reject');
  expect(r.status === 200 && zeile(neuE)?.status === 'answered', `R4 a rejection still works (HTTP ${r.status})`);
}

// ══ R5 — duplicate channel_id is refused whole ══════════════════════════
{
  const vorher = leser();
  const acls = [
    { channel_id: '__call__', reader_ids: [admin.id] },
    { channel_id: 'ch-x', reader_ids: [admin.id] },
    { channel_id: 'ch-x', reader_ids: [gast.id] },
  ];
  const norm = acls
    .map((e) => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter((e) => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  const aclsHash = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const version = Date.now() + 1000;
  const timestamp = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: HAUS, gruender_id: gruender.id, version, timestamp, acls,
      signature: await signiere(gruender.priv, `space-channel-acl|${HAUS}|${gruender.id}|${version}|${aclsHash}|${timestamp}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  let body = {};
  try { body = await r.json(); } catch {}
  expect(r.status === 400 && body.error === 'duplicate_channel_id', `R5 a duplicate channel_id is refused (HTTP ${r.status} ${body.error ?? ''})`);
  expect(JSON.stringify(leser()) === JSON.stringify(vorher), 'R5 the previous list stays standing');
  await new Promise((res) => setTimeout(res, 1100));
  await publiziereAnwesenheitsListe(BASE, HAUS, gruender.id, schluessel(gruender), [admin.id, gast.id, neuA.id]);
  expect(JSON.stringify(leser()) === JSON.stringify([admin.id, gast.id, neuA.id]), 'R5 the next clean publication goes through');
}

// ══ R6 — /space-ban checks the id form ══════════════════════════════════
{
  const ts = Date.now();
  const device = 'not-a-device-id';
  const r = await fetch(`${BASE}/space-ban`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({
      space_id: HAUS, device_id: device, set_by: gruender.id, timestamp: ts,
      signature: await signiere(gruender.priv, `space-ban-set|${gruender.id}|${HAUS}|${device}|${ts}`),
      set_by_public_key_jwk: gruender.jwk,
    }),
  });
  let body = {};
  try { body = await r.json(); } catch {}
  expect(r.status === 400 && body.error === 'device_id_form', `R6 a ban on a malformed id is refused (HTTP ${r.status} ${body.error ?? ''})`);
}

for (const ws of leitungen) { try { ws.close(); } catch {} }
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
