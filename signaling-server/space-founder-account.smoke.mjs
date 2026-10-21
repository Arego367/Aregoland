// 3510aa — every device of the founder's account acts as the founder (Aras
// 3510p: „mein Haus soll über alle meine Geräte gleich sein").
//
//  * /space-channel-acl: the founder's second device publishes the lists; a
//    stranger is refused.
//  * Join requests: the second device lists what was asked of the first and
//    answers it; the row keeps its addressee (the asker anchors the founder on
//    it) and never carries the sibling's own bundle under the founder's id.
//  * /space-sync-request: named the first device, the ask reaches the second
//    one while the first is off.
//  * A route behind `isSpaceFounderActor` (GET /space-bans) takes the sibling.
//
// Run: `node signaling-server/space-founder-account.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-founder-account.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} failed (setup failed — stop)`); process.exit(1); }
}
const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));
async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const erstes = await makeIdentity();   // the founder device (main)
const zweites = await makeIdentity();  // the founder's second device
const mitglied = await makeIdentity();
const fremd = await makeIdentity();
const EUDI = `eudi-3510aa-${process.pid}`;

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([erstes, zweites, mitglied, fremd].map((x) => [x.id, 18]))),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(String(b)));
child.stderr.on('data', (b) => out.push(String(b)));
const sockets = [];

try {
  {
    const deadline = Date.now() + 10000;
    let ready = false;
    while (Date.now() < deadline) {
      try { if ((await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
      await pause(100);
    }
    aufbau(ready, 'server up');
  }
  for (const d of [erstes, zweites]) {
    const r = await fetch(`${BASE}/identity/link`, { method: 'POST', headers: JSON_H, body: JSON.stringify(await signIdentityLink(d, EUDI)) });
    aufbau(r.status === 200, `device linked to the founder's account`);
  }
  const HAUS = gebundeneHausKennung(erstes.id, '3510aa-haus');
  const erstesWs = await online(TEST_PORT, erstes);
  sockets.push(erstesWs);
  {
    const ts = Date.now();
    const r = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/subscription`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({ gruender_id: erstes.id, timestamp: ts, signature: await sign(erstes.priv, `space-sub-init|${HAUS}|${erstes.id}|${ts}`), gruender_public_key_jwk: erstes.jwk }),
    });
    aufbau(r.status === 200, 'house anchored on the first device');
  }

  console.log('\n── the lists ──');
  const publizieren = async (who, version) => {
    const acls = [{ channel_id: '__call__', reader_ids: [erstes.id, zweites.id, mitglied.id] }];
    const ts = Date.now();
    return fetch(`${BASE}/space-channel-acl`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        space_id: HAUS, gruender_id: who.id, version, timestamp: ts, acls,
        signature: await sign(who.priv, `space-channel-acl|${HAUS}|${who.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
        gruender_public_key_jwk: who.jwk,
      }),
    });
  };
  let r = await publizieren(zweites, Date.now());
  expect(r.status === 200, 'the founder\'s second device publishes the lists');
  r = await publizieren(fremd, Date.now() + 1);
  expect(r.status === 403, 'a stranger does not');
  r = await publizieren(erstes, Date.now() - 60_000);
  expect(r.status === 409, 'an older version from the first device does not overwrite the newer one (newest wins)');

  console.log('\n── join requests ──');
  const mitgliedWs = await online(TEST_PORT, mitglied);
  sockets.push(mitgliedWs);
  {
    const ts = Date.now();
    r = await fetch(`${BASE}/join-request`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        user_id: mitglied.id, user_name: '', space_id: HAUS, gruender_id: erstes.id,
        signature: await sign(mitglied.priv, `join-request|${mitglied.id}|${HAUS}|${erstes.id}|${ts}`), timestamp: ts,
        user_public_key_jwk: mitglied.jwk,
      }),
    });
    aufbau(r.status === 200, `a member asks the first device (${r.status} ${JSON.stringify(await r.clone().json().catch(() => null))})`);
  }
  erstesWs.close();
  await pause(200);
  const zweitesWs = await online(TEST_PORT, zweites);
  sockets.push(zweitesWs);
  const gehoert = [];
  zweitesWs.on('message', (m) => { try { gehoert.push(JSON.parse(m.toString())); } catch {} });
  {
    const ts = Date.now();
    const sig = await sign(zweites.priv, `join-requests|${zweites.id}|${ts}`);
    const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(zweites.id)}`, {
      headers: { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(zweites.jwk) },
    });
    const list = (await res.json()).requests ?? [];
    expect(list.some((q) => q.user_id === mitglied.id && q.space_id === HAUS && q.gruender_id === erstes.id),
      'the second device lists the request asked of the first');
  }
  const antworten = async (who) => {
    const ts = Date.now();
    return fetch(`${BASE}/join-request/respond`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        user_id: mitglied.id, space_id: HAUS, gruender_id: who.id, action: 'approve',
        signature: await sign(who.priv, `join-respond|${who.id}|${mitglied.id}|${HAUS}|approve|${ts}`), timestamp: ts,
        gruender_public_key_jwk: who.jwk,
        gruender_bundle: { publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, bundle: { v: 1, deviceId: who.id, signalIdentityKey: 'ik', registrationId: 7, signedPreKeyId: 1, signedPreKey: 'spk', signedPreKeySignature: 'sig', accountSig: 'acc' } },
      }),
    });
  };
  r = await antworten(fremd);
  expect(r.status === 403, 'a stranger cannot answer it');
  r = await antworten(zweites);
  expect(r.status === 200, 'the second device answers it while the first is off');
  {
    const ts = Date.now();
    const sig = await sign(mitglied.priv, `join-requests-mine|${mitglied.id}|${ts}`);
    const res = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(mitglied.id)}`, {
      headers: { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(mitglied.jwk) },
    });
    const mine = await res.json();
    const row = (mine.requests ?? mine.responses ?? (Array.isArray(mine) ? mine : [])).find?.((q) => q.space_id === HAUS) ?? null;
    expect(!!row && row.gruender_id === erstes.id, 'the member\'s answer names the device it asked (the founder anchor stays)');
    expect(!!row && !row.gruender_bundle, '… and carries no bundle of the sibling under that id');
  }

  console.log('\n── sync request ──');
  {
    const ts = Date.now();
    r = await fetch(`${BASE}/space-sync-request`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        founder_id: erstes.id, requester_id: mitglied.id, space_id: HAUS, timestamp: ts,
        signature: await sign(mitglied.priv, `space-sync-request|${HAUS}|${mitglied.id}|${ts}`), requester_public_key_jwk: mitglied.jwk,
      }),
    });
    await pause();
    expect(r.status === 200 && gehoert.some((f) => f.type === 'space_sync_request' && f.space_id === HAUS && f.requester_id === mitglied.id),
      'asked of the first device (off), the sync request reaches the second');
  }

  console.log('\n── a founder-only read ──');
  {
    const ts = Date.now();
    const res = await fetch(`${BASE}/space-bans?space_id=${encodeURIComponent(HAUS)}`, {
      headers: { 'x-aregoland-id': zweites.id, 'x-aregoland-signature': await sign(zweites.priv, `space-bans-list|${zweites.id}|${HAUS}|${ts}`), 'x-aregoland-timestamp': String(ts) },
    });
    const resF = await fetch(`${BASE}/space-bans?space_id=${encodeURIComponent(HAUS)}`, {
      headers: { 'x-aregoland-id': fremd.id, 'x-aregoland-signature': await sign(fremd.priv, `space-bans-list|${fremd.id}|${HAUS}|${ts}`), 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(fremd.jwk) },
    });
    expect(res.status === 200 && resF.status === 403, `the ban list opens to the second device (${res.status}), not to a stranger (${resF.status})`);
  }
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
}
if (fail) console.log(out.join('').split('\n').filter((l) => /error|Error/.test(l)).slice(-10).join('\n'));
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
