// 3510bg — a house is bound to the account, not to the device that founded it
// (Aras 3510bf, Q362).
//
// The founder's first device is removed from the account by the second:
//   * the removed device loses every founder right at once (it may not
//     publish the house's lists any more);
//   * the second device keeps them (it publishes the lists);
//   * when the server's purge of the removed device runs, the house stays
//     (no founder-gone, no dissolve) and the second device still acts for it;
//   * a stranger never had and has no right;
//   * 3510bh: the second device moves a house's founder seat to itself inside
//     the account — `/space-founder-continue` with its own signature alone —
//     and the server's anchor follows; a stranger cannot do that.
// Mutant (tests/mutants/signaling-server/space-founder-carry.smoke.mjs.patch):
// the purge's spare rule taken out — the house goes founder-gone and the
// second device loses it.
//
// Run: `node signaling-server/space-founder-carry.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity, online, signIdentityLink, signIdentityUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;
const TEST_DB = smokeDbPath('space-founder-carry.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} failed (setup failed — stop)`); process.exit(1); }
}
const sign = async (priv, text) => Buffer.from(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text))).toString('base64');
const pause = (ms = 200) => new Promise((r) => setTimeout(r, ms));
async function aclsHashHex(acls) {
  const norm = acls.map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() })).filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const erstes = await makeIdentity();
const zweites = await makeIdentity();
const fremd = await makeIdentity();
process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries([erstes, zweites, fremd].map((x) => [x.id, 18])));
// The server signs every approval (1617s); the run brings its own pair.
const freigabePaar = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
process.env.FOUNDER_TRANSFER_SIGNING_KEY = Buffer.from(await subtle.exportKey('pkcs8', freigabePaar.privateKey)).toString('base64');
const server = await import('./server.js');
{
  const deadline = Date.now() + 8000; let ready = false;
  while (Date.now() < deadline) { try { if ((await fetch(`${BASE}/api/health`)).ok) { ready = true; break; } } catch {} await pause(100); }
  aufbau(ready, 'server up');
}
const sockets = [];
const EUDI = 'eudi-k-a'; // short: in-process, a made-up anchor of ~16+ characters fails the second link (harness quirk, see cheatsheet)

async function link(d, eudi) {
  const r = await fetch(`${BASE}/identity/link`, { method: 'POST', headers: JSON_H, body: JSON.stringify(await signIdentityLink(d, eudi)) });
  aufbau(r.status === 200, `device linked (${r.status} ${(await r.text()).slice(0, 160)})`);
}
async function anchor(who, spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ gruender_id: who.id, timestamp: ts, signature: await sign(who.priv, `space-sub-init|${spaceId}|${who.id}|${ts}`), gruender_public_key_jwk: who.jwk }),
  });
  aufbau(r.status === 200, 'house anchored by the first device');
}
let version = Date.now();
async function publish(who, spaceId) {
  version += 1;
  const acls = [{ channel_id: '__call__', reader_ids: [erstes.id, zweites.id] }];
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: who.id, version, timestamp: ts, acls,
      signature: await sign(who.priv, `space-channel-acl|${spaceId}|${who.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
      gruender_public_key_jwk: who.jwk,
    }),
  });
  return r.status;
}

try {
  await link(zweites, EUDI);
  await link(erstes, EUDI);
  for (const d of [erstes, zweites]) sockets.push(await online(TEST_PORT, d));
  const HAUS = gebundeneHausKennung(erstes.id, '3510bg');
  await anchor(erstes, HAUS);
  expect(await publish(erstes, HAUS) === 200 && await publish(zweites, HAUS) === 200, 'before: both devices of the account act for the house');

  console.log('\n── 3510bh: the seat moves inside the account ──');
  const HAUS_B = gebundeneHausKennung(erstes.id, '3510bh');
  await anchor(erstes, HAUS_B);
  const weiter = async (who) => {
    const ts = Date.now();
    const canonical = `space-founder-continue|${HAUS_B}|${erstes.id}|${who.id}|${ts}`;
    return fetch(`${BASE}/space-founder-continue`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({ space_id: HAUS_B, old_id: erstes.id, new_id: who.id, timestamp: ts, new_signature: await sign(who.priv, canonical), new_public_key_jwk: who.jwk }),
    });
  };
  const fremdWeiter = await weiter(fremd);
  expect(fremdWeiter.status === 403, `a stranger cannot take the seat without the old device's signature (${fremdWeiter.status})`);
  const zweitesWeiter = await weiter(zweites);
  const zw = await zweitesWeiter.json().catch(() => ({}));
  expect(zweitesWeiter.status === 200 && zw.anchor === zweites.id && zw.approval?.new_founder_id === zweites.id && !!zw.approval?.signature,
    `the second device takes the seat with its own signature; the server approves and swings its anchor (${zweitesWeiter.status} ${JSON.stringify(zw).slice(0, 160)})`);
  expect(await publish(zweites, HAUS_B) === 200, '… and acts as the founder there');

  console.log('\n── the founding device is removed from the account ──');
  const r = await fetch(`${BASE}/identity/unlink`, { method: 'POST', headers: JSON_H, body: JSON.stringify(await signIdentityUnlink(zweites, EUDI, erstes.id)) });
  aufbau(r.status === 200, 'the second device removes the first from the account');
  expect(await publish(erstes, HAUS) === 403, 'the removed device has no founder right any more');
  expect(await publish(zweites, HAUS) === 200, 'the second device keeps them — the house stays with the account');
  expect(await publish(fremd, HAUS) === 403, 'a stranger has none');

  console.log('\n── the purge of the removed device ──');
  await server.purgeSingleDeviceId(erstes.id, { reason: 'auto_cleanup' });
  expect(await publish(zweites, HAUS) === 200, 'after the purge the house still stands and the second device acts for it');

} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
}
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
