// Cover sheet 2945 (Aras, 2945o) — the server age gate applies to EVERY
// anchored house, not only to houses listed in `public_spaces`.
//
// "Public" only means a house can be found. Every house is registered (anchor,
// `space_subscriptions`) and runs by FSK: its level is `spaceBaseFskLevels`
// (own setting, approval, founding level, else {18}). Before, `spaceFskDenial`
// returned "allowed" for every house without a directory row, so an FSK 12-17
// account could ask to join, sync into and call into a private {18} house.
//
// 2945ai (Aras 2943af): the level gates only finding and entering. Who is in
// the house — the FSK-16 founder of a {18} house, a child its guardian brought
// in — keeps sync, rooms and call.
//
// WHAT THIS RUN PINS DOWN:
//   P1  private anchored {18} house: FSK-16 applicant -> 403 fsk_zu_niedrig,
//       FSK-18 applicant -> 200 (entry door)
//   P2  the FSK-16 founder syncs in his own house, and so does a second
//       device of his account
//   P3  2945ai: an FSK-16 member of the {18} house keeps syncing
//   P4  the founder's own setting ({16,18}) opens the entry door for FSK 16
//   P5  a house the server never heard of (no row, no anchor) is not gated
//
// Run: node signaling-server/fsk-private-house-gate.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import {
  gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('fsk-private-house-gate.db');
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

const gruender = await makeIdentity();      // FSK 16
const gruenderZweit = await makeIdentity(); // second device of the founder's account, FSK 16
const mitglied16 = await makeIdentity();    // member, FSK 16
const mitglied18 = await makeIdentity();    // member, FSK 18
const antrag16 = await makeIdentity();
const antrag18 = await makeIdentity();
const alle = [gruender, gruenderZweit, mitglied16, mitglied18, antrag16, antrag18];
const stufe = new Map([
  [gruender.id, 16], [gruenderZweit.id, 16], [mitglied16.id, 16],
  [mitglied18.id, 18], [antrag16.id, 16], [antrag18.id, 18],
]);

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries(stufe));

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
const HAUS = gebundeneHausKennung(gruender.id, '2945o-private');
await verankereHaus(BASE, HAUS, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk });
await publiziereAnwesenheitsListe(BASE, HAUS, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk },
  [mitglied16.id, mitglied18.id]);
{
  const jetzt = new Date().toISOString();
  for (const id of [gruender.id, gruenderZweit.id]) {
    db.run(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
            VALUES (?, ?, 0, ?, ?)`, ['hash-gruender-2945o', id, jetzt, jetzt]);
  }
}
const inDirectory = db.exec(`SELECT 1 FROM public_spaces WHERE space_id = ?`, [HAUS]);
expect(!inDirectory.length || !inDirectory[0].values.length, 'SETUP the house is private (no directory row)');

async function anfrage(wer, haus = HAUS) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      user_id: wer.id, space_id: haus, gruender_id: gruender.id, timestamp: ts,
      signature: await signiere(wer.priv, `join-request|${wer.id}|${haus}|${gruender.id}|${ts}`),
      user_public_key_jwk: wer.jwk,
    }),
  });
  let body = {};
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
}
async function sync(wer, ziel) {
  const r = await fetch(`${BASE}/space-sync`, {
    method: 'POST', headers: { ...JSON_H, 'x-session-token': tokens.get(wer.id) },
    body: JSON.stringify({ target_user_id: ziel.id, space_id: HAUS, payload: { space_id: HAUS, probe: true } }),
  });
  let body = {};
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
}
const fskDenied = (r) => r.status === 403 && r.body.error === 'fsk_zu_niedrig';

// P1
{
  const a16 = await anfrage(antrag16);
  expect(fskDenied(a16), `P1 FSK-16 applicant at a private {18} house -> 403 fsk_zu_niedrig (HTTP ${a16.status} ${a16.body.error ?? ''})`);
  const a18 = await anfrage(antrag18);
  expect(a18.status === 200, `P1 FSK-18 applicant -> 200 (HTTP ${a18.status})`);
}
// P2
{
  const g = await sync(gruender, mitglied18);
  expect(!fskDenied(g), `P2 FSK-16 founder syncs in his own house (HTTP ${g.status} ${g.body.error ?? ''})`);
  const z = await sync(gruenderZweit, mitglied18);
  expect(!fskDenied(z), `P2 second device of the founder's account syncs (HTTP ${z.status} ${z.body.error ?? ''})`);
}
// P3
{
  const m = await sync(mitglied16, mitglied18);
  expect(!fskDenied(m), `P3 2945ai: FSK-16 member of the {18} house keeps syncing (HTTP ${m.status} ${m.body.error ?? ''})`);
  const m18 = await sync(mitglied18, gruender);
  expect(!fskDenied(m18), `P3 ANCHOR: the FSK-18 member syncs (HTTP ${m18.status} ${m18.body.error ?? ''})`);
}
// P4
{
  db.run(`INSERT OR REPLACE INTO space_own_fsk (space_id, fsk_stufen, gesetzt_am) VALUES (?, ?, ?)`,
    [HAUS, JSON.stringify([16, 18]), new Date().toISOString()]);
  const a16 = await anfrage(antrag16);
  expect(a16.status === 200, `P4 own setting {16,18} lets the FSK-16 applicant in (HTTP ${a16.status} ${a16.body.error ?? ''})`);
}
// P5
{
  const unbekannt = gebundeneHausKennung(gruender.id, '2945o-never-anchored');
  const a = await anfrage(antrag16, unbekannt);
  expect(a.status === 200, `P5 a house the server never heard of is not gated (HTTP ${a.status} ${a.body.error ?? ''})`);
}

for (const ws of leitungen) { try { ws.close(); } catch {} }
console.log(`\n${ok} ok, ${fail} failed`);
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
process.exit(fail === 0 ? 0 : 1);
