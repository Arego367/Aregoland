// Smoke test for 2956 — a guest in a house call (in the call, not in its house).
//
// CEO 2943r/2945p: letting someone into a house call must not make him a house
// member. A participant asks for a call-only seat (`space_call_admit_guest`);
// the seat lives in RAM on the running call and lets exactly that device past
// the membership gate of `space-call:<house>` — age and the guardian's call
// switch still count. It ends with the call, when the guest hangs up, or when a
// moderator removes him.
//
// Checks:
//  1. Without a seat an outsider stays out, silently (unchanged 1197/1660).
//  2. A member in the call admits the outsider → `space_call_guest_admitted`;
//     the outsider joins; both sides see him in `guestIds`.
//  3. A guest cannot admit anybody; an insider who is not in the call cannot.
//  4. An under-age device is refused unspecifically (`not_possible`).
//  5. One admission = one person: the first device takes the seat, the
//     sibling's seat falls away.
//  6. A guest who hangs up cannot walk back in.
//  7. The last member leaves → the call ends for the guests (`space_call_ended`).
//  8. A kick hands the moderator on to a member, never to a guest (2956q).
//  9. A kick that leaves only guests ends the call (2956q).
// In 7 and 9 the house's node hears the call end LAST: its final call frame
// has participantCount 0, not the leave/kick frame with the guests (2956ak).
//
// Run: `node signaling-server/space-call-guest.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online, lineProof } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-call-guest-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function publishAcl(spaceId, founder, acls, version) {
  const ts = Date.now();
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: founder.deviceId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
}

/** A house-wide node of the house, paired by its founder; `log` gets every frame it hears. */
async function houseNode(spaceId, founder) {
  const identity = await generateIdentity();
  const token = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const ats = Date.now();
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ token, public_key: identity.publicKeyJwk, label: 'n', signature: await signCanonical(identity.privateKey, `announce|${token}|${ats}`), timestamp: ats }),
  });
  assertEq(res.status, 200, 'announce');
  const cts = Date.now();
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': founder.deviceId },
    body: JSON.stringify({
      token, space_id: spaceId, scoped_rooms: [], label: 'n', claimed_by: founder.deviceId,
      signature: await signCanonical(founder.privateKey, `claim|${token}|${spaceId}|${founder.deviceId}|${cts}`), timestamp: cts,
    }),
  });
  assertEq(res.status, 200, 'claim');
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: identity.privateKey })).json();
  const ws = new WebSocket(WS_URL);
  const log = [];
  ws.on('message', (raw) => { try { log.push(JSON.parse(raw.toString())); } catch {} });
  ws.on('error', () => {});
  await new Promise((r) => ws.once('open', r));
  const ts = Date.now();
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: await signCanonical(identity.privateKey, `node-auth|${node.id}|${ts}`) }));
  await sleep(300);
  assertTrue(log.some((m) => m.type === 'node_auth_ok'), 'node_auth_ok');
  return { ws, log };
}

/** The node's call frames since `from`: the last one must say the call is over. */
function nodeHeardEnd(node, from, label) {
  const frames = node.log.slice(from).filter((m) => m.type === 'space_call_participant_left');
  assertTrue(frames.length > 0, `${label}: node heard no leave`);
  const last = frames[frames.length - 1];
  assertEq(last.participantCount, 0, `${label}: last frame at the node`);
}

/**
 * A call line that stays open: signed auth, then `join space-call:<id>` after
 * `auth_ok` (like the real client). `log` collects every frame.
 */
function openCall(spaceId, identity) {
  const ws = new WebSocket(WS_URL);
  const log = [];
  let joined = false;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    log.push(m);
    if (m.type === 'auth_ok' && !joined) {
      joined = true;
      ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
    }
  });
  ws.on('error', () => {});
  ws.on('open', async () => {
    // 2955bs: the proof is bound to this line (auth_v 3).
    const proof = await lineProof(ws, { id: identity.deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
    ws.send(JSON.stringify({ type: 'auth', ...proof }));
  });
  return {
    ws, log,
    send: (obj) => ws.send(JSON.stringify(obj)),
    close: () => { try { ws.close(); } catch {} },
    has: (type) => log.some((m) => m.type === type),
    last: (type) => [...log].reverse().find((m) => m.type === type),
  };
}

const founder = await generateIdentity();    // founder + member
const member = await generateIdentity();     // member in the call
const guest = await generateIdentity();      // contact of the member, adult, no member
const guestPhone = await generateIdentity(); // the guest's second device (same admission)
const child = await generateIdentity();      // under age for the house
const stranger = await generateIdentity();   // nobody let him in

async function run() {
  const proc = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.deviceId]: 18, [member.deviceId]: 18, [guest.deviceId]: 18,
        [guestPhone.deviceId]: 18, [stranger.deviceId]: 18, [child.deviceId]: 6,
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = [];
  proc.stdout.on('data', (b) => out.push(['out', b.toString()]));
  proc.stderr.on('data', (b) => out.push(['err', b.toString()]));
  let procExit = null;
  proc.on('exit', (code, signal) => { procExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (procExit) throw new Error(`server ended at start (code=${procExit.code}, signal=${procExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await sleep(100);
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-2956-guest');
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));
    // Every device has been online once — the server reads the age from the
    // account row the login writes, an unknown device counts as 0.
    for (const [who, fsk] of [[guest, 18], [guestPhone, 18], [stranger, 18], [child, 6]]) {
      sockets.push(await online(TEST_PORT, { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey }, { fsk }));
    }

    await check('setup: anchor + call list founder+member', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.privateKey, `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'anchor');
      const acl = await publishAcl(spaceId, founder, [{ channel_id: '__call__', reader_ids: [founder.deviceId, member.deviceId] }], 1);
      assertEq(acl.status, 200, 'acl');
    });

    let node;
    await check('setup: a house-wide node listens', async () => {
      node = await houseNode(spaceId, founder);
      sockets.push(node.ws);
    });

    const m = openCall(spaceId, member);
    sockets.push(m.ws);
    await sleep(700);

    await check('member is in the call', async () => {
      assertTrue(m.has('space_call_joined'), 'space_call_joined expected');
    });

    await check('1: without a seat the guest stays out, silently', async () => {
      const g = openCall(spaceId, guest);
      await sleep(700);
      g.close();
      assertTrue(!g.has('space_call_joined'), 'no join expected');
      assertTrue(!g.has('space_call_error'), 'no answer expected');
    });

    await check('3: an insider who is NOT in the call cannot admit', async () => {
      const f = openCall(spaceId + '-elsewhere', founder);
      await sleep(500);
      f.send({ type: 'space_call_admit_guest', spaceId, requestId: 'r-f', deviceIds: [stranger.deviceId] });
      await sleep(400);
      f.close();
      assertTrue(!f.has('space_call_guest_admitted') && !f.has('space_call_guest_refused'), 'no answer expected');
    });

    await check('4: an under-age device is refused, unspecific', async () => {
      m.send({ type: 'space_call_admit_guest', spaceId, requestId: 'r-child', deviceIds: [child.deviceId] });
      await sleep(400);
      const r = m.last('space_call_guest_refused');
      assertTrue(!!r, 'refusal expected');
      assertEq(r.requestId, 'r-child', 'requestId');
      assertEq(r.reason, 'not_possible', 'reason');
    });

    let g;
    await check('2: member admits the guest (two devices) → admitted', async () => {
      m.send({ type: 'space_call_admit_guest', spaceId, requestId: 'r-guest', deviceIds: [guest.deviceId, guestPhone.deviceId] });
      await sleep(400);
      const a = m.last('space_call_guest_admitted');
      assertTrue(!!a, 'admitted expected');
      assertEq(a.requestId, 'r-guest', 'requestId');
      assertEq(JSON.stringify([...a.deviceIds].sort()), JSON.stringify([guest.deviceId, guestPhone.deviceId].sort()), 'deviceIds');
    });

    await check('2: the guest joins and is marked as guest on both sides', async () => {
      g = openCall(spaceId, guest);
      sockets.push(g.ws);
      await sleep(800);
      const joined = g.last('space_call_joined');
      assertTrue(!!joined, 'space_call_joined expected');
      assertTrue(joined.guestIds.includes(guest.deviceId), 'guest in guestIds (guest side)');
      assertTrue(!joined.moderatorIds.includes(guest.deviceId), 'guest is no moderator');
      const pj = m.last('space_call_participant_joined');
      assertTrue(!!pj && pj.deviceId === guest.deviceId, 'participant_joined for guest');
      assertTrue(pj.guestIds.includes(guest.deviceId), 'guest in guestIds (member side)');
    });

    await check('5: the sibling seat fell away when the first device took it', async () => {
      const p = openCall(spaceId, guestPhone);
      await sleep(700);
      p.close();
      assertTrue(!p.has('space_call_joined'), 'second device must not join');
    });

    await check('3: a guest cannot admit anybody', async () => {
      g.send({ type: 'space_call_admit_guest', spaceId, requestId: 'r-g', deviceIds: [stranger.deviceId] });
      await sleep(400);
      assertTrue(!g.has('space_call_guest_admitted') && !g.has('space_call_guest_refused'), 'no answer expected');
      const s = openCall(spaceId, stranger);
      await sleep(700);
      s.close();
      assertTrue(!s.has('space_call_joined'), 'stranger must stay out');
    });

    await check('6: a guest who hangs up cannot walk back in', async () => {
      g.send({ type: 'space_call_leave', spaceId });
      await sleep(300);
      g.close();
      const left = m.last('space_call_participant_left');
      assertTrue(!!left && left.deviceId === guest.deviceId, 'member sees the guest leave');
      const again = openCall(spaceId, guest);
      await sleep(700);
      again.close();
      assertTrue(!again.has('space_call_joined'), 'no rejoin on the old seat');
    });

    await check('7: last member leaves → the call ends for the guests', async () => {
      m.send({ type: 'space_call_admit_guest', spaceId, requestId: 'r-again', deviceIds: [guest.deviceId] });
      await sleep(400);
      const g2 = openCall(spaceId, guest);
      sockets.push(g2.ws);
      await sleep(800);
      assertTrue(g2.has('space_call_joined'), 'guest back in on a new seat');
      const from = node.log.length;
      m.send({ type: 'space_call_leave', spaceId });
      await sleep(400);
      assertTrue(g2.has('space_call_ended'), 'space_call_ended expected at the guest');
      nodeHeardEnd(node, from, 'leave');
      const late = openCall(spaceId, guest);
      await sleep(700);
      late.close();
      assertTrue(!late.has('space_call_joined'), 'seat died with the call');
    });

    // 2956q — a kick hands the (legacy, no moderator list) moderator on like a
    // leave: never to a guest, and a kick that leaves only guests ends the call.
    let f2, g3;
    await check('8: a kicked moderator hands on to a member, not to the guest', async () => {
      const m2 = openCall(spaceId, member);
      sockets.push(m2.ws);
      await sleep(700);
      assertTrue(m2.has('space_call_joined'), 'member opens a new call');
      m2.send({ type: 'space_call_admit_guest', spaceId, requestId: 'r-kick', deviceIds: [guest.deviceId] });
      await sleep(400);
      g3 = openCall(spaceId, guest);
      sockets.push(g3.ws);
      await sleep(700);
      f2 = openCall(spaceId, founder);
      sockets.push(f2.ws);
      await sleep(700);
      assertTrue(g3.has('space_call_joined') && f2.has('space_call_joined'), 'guest and founder in the call');
      // Joined in this order: member (moderator), guest, founder.
      m2.send({ type: 'space_call_kick', spaceId, targetId: member.deviceId });
      await sleep(400);
      const left = f2.last('space_call_participant_left');
      assertTrue(!!left && left.deviceId === member.deviceId && left.reason === 'kicked', 'founder sees the kick');
      assertEq(left.moderatorId, founder.deviceId, 'moderator handed to the founder');
      assertTrue(!g3.has('space_call_ended'), 'the call goes on for the guest');
    });

    await check('9: a kick that leaves only the guest ends the call for him', async () => {
      const from = node.log.length;
      f2.send({ type: 'space_call_kick', spaceId, targetId: founder.deviceId });
      await sleep(400);
      assertTrue(g3.has('space_call_ended'), 'space_call_ended expected at the guest');
      nodeHeardEnd(node, from, 'kick');
      assertTrue(node.log.slice(from).some((m) => m.type === 'space_call_kicked'), 'kicked frame reaches the node');
      const late = openCall(spaceId, guest);
      await sleep(700);
      late.close();
      assertTrue(!late.has('space_call_joined'), 'seat died with the call');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of out.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    proc.kill('SIGKILL');
  }

  if (failures > 0) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
  console.log('\nAll checks passed.');
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
