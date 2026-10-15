// 597am — the browser extension as a scoped, READ-ONLY vault device.
//
// What holds (`vault-devices.js`, card 13.8):
//   1. Only an EUDI-confirmed FULL device of the account registers it, with the
//      owner proof over the anchor; a forged signature, an unconfirmed device,
//      a key that does not certify the extension's id are refused.
//   2. The own devices see it in `/identity/list` (`vault_devices`, role vault,
//      its public key) — and the answer carries no anchor.
//   3. It asks for its peers itself (`/identity/vault-peers`, own signature):
//      the account's person devices, not the Nest and not another account.
//   4. Rooms: it sits in a `vtrtc:` pair room with an own device; it is turned
//      away from `dsrtc:` (device sync) and `nbrtc:`, and a device of ANOTHER
//      account is turned away from its `vtrtc:` room.
//   5. It never becomes a person device (`/identity/link` with its id → 409).
//   6. Removed (`/identity/unlink-vault`): out of the list, no peers, no room.
//
// Runs as:  node signaling-server/vault-device.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity, signIdentityLink, signIdentityList, lineProof } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('vault-device-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

let ok = 0, fail = 0;
const open = [];
async function check(name, fn) {
  const before = open.length;
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (e) { fail++; console.error(`✗ ${name} — ${e?.message || e}`); }
  finally { for (const l of open.splice(before)) l.close(); await new Promise((r) => setTimeout(r, 150)); }
}
const eq = (a, b, label) => { if (a !== b) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const yes = (c, label) => { if (!c) throw new Error(label); };

async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function vaultCall(path, caller, eudi, target, extra = {}, { signer = caller } = {}) {
  const timestamp = new Date().toISOString();
  const action = path === '/identity/link-vault' ? 'identity_link_vault' : 'identity_unlink_vault';
  return post(path, {
    eudi_hash: eudi, device_id: caller.id, public_key_jwk: caller.jwk,
    target_device_id: target.id, target_public_key_jwk: target.jwk, device_name: 'Chrome-Erweiterung',
    signature: await sign(signer, caller.id + action + eudi + target.id + timestamp), timestamp, ...extra,
  });
}
async function peersOf(v) {
  const timestamp = String(Date.now());
  return post('/identity/vault-peers', { device_id: v.id, public_key_jwk: v.jwk, timestamp, signature: await sign(v, v.id + 'vault_peers' + timestamp) });
}
async function line() {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const frames = [];
  ws.on('message', (m) => { try { frames.push(JSON.parse(m.toString())); } catch {} });
  const l = {
    ws, frames,
    send: (o) => { try { ws.send(JSON.stringify(o)); } catch {} },
    async wait(pred, ms = 1500, from = 0) {
      const end = Date.now() + ms;
      while (Date.now() < end) { const t = frames.slice(from).find(pred); if (t) return t; await new Promise((r) => setTimeout(r, 25)); }
      return null;
    },
    close: () => { try { ws.close(); } catch {} },
  };
  open.push(l);
  return l;
}
async function join(l, room, ident) {
  const from = l.frames.length;
  l.send({ type: 'join', roomId: room, mux: true, ...(await lineProof(l.ws, ident, 'join')) });
  return l.wait((m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === room, 1500, from);
}

const EUDI = 'eudi-hash-597am-konto-eins';
const EUDI_OTHER = 'eudi-hash-597am-konto-zwei';
const f1 = await makeIdentity();   // founder → EUDI-confirmed
const f2 = await makeIdentity();   // second device → not confirmed
const other = await makeIdentity(); // another account
const ext = await makeIdentity();  // the browser extension
const stranger = await makeIdentity();
const VTRTC = 'vtrtc:597amvaultfeedplatzhalterAA';
const DSRTC = 'dsrtc:597amdevicesyncplatzhalterA';
const NBRTC = 'nbrtc:597amnestbyteplatzhalterAAA';

const server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const errors = [];
server.stderr?.on('data', (d) => errors.push(String(d)));
async function ready() {
  const end = Date.now() + 15_000;
  while (Date.now() < end) { try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`server not ready\n${errors.join('')}`);
}

try {
  await ready();
  await check('0 accounts (precondition)', async () => {
    eq((await post('/identity/link', await signIdentityLink(f1, EUDI, { device_name: 'Handy' }))).status, 200, 'f1 linked');
    eq((await post('/identity/link', await signIdentityLink(f2, EUDI, { device_name: 'Tablet' }))).status, 200, 'f2 linked');
    eq((await post('/identity/link', await signIdentityLink(other, EUDI_OTHER, { device_name: 'Fremd' }))).status, 200, 'other linked');
  });

  await check('1 only a confirmed own device registers it, with a valid proof', async () => {
    eq((await vaultCall('/identity/link-vault', f1, EUDI, ext, {}, { signer: stranger })).status, 403, 'forged signature refused');
    eq((await vaultCall('/identity/link-vault', f2, EUDI, ext)).json?.error, 'device_not_verified', 'unconfirmed device refused');
    eq((await vaultCall('/identity/link-vault', other, EUDI, ext)).status, 403, 'device of another account refused');
    const wrongKey = await vaultCall('/identity/link-vault', f1, EUDI, ext, { target_public_key_jwk: stranger.jwk });
    eq(wrongKey.status, 403, 'a key that does not certify the extension id refused');
    eq((await vaultCall('/identity/link-vault', f1, EUDI, ext)).status, 200, 'f1 registers the extension');
  });

  await check('2 the own devices see it, without the anchor', async () => {
    const r = await post('/identity/list', await signIdentityList(f2, EUDI));
    eq(r.status, 200, 'list answered');
    const v = (r.json?.vault_devices ?? []).find((d) => d.device_id === ext.id);
    yes(!!v, 'the extension is listed');
    eq(v.role, 'vault', 'with role vault');
    eq(v.public_key_jwk?.x, ext.jwk.x, 'with its public key');
    yes(!JSON.stringify(r.json).includes(EUDI), 'no anchor in the answer');
    yes(!(r.json?.linked_identities ?? []).some((d) => d.device_id === ext.id), 'not among the person devices');
  });

  await check('3 it gets its peers itself — own person devices only', async () => {
    const r = await peersOf(ext);
    eq(r.status, 200, 'peers answered');
    const peers = r.json?.peers ?? [];
    yes(peers.includes(f1.id) && peers.includes(f2.id), 'both own devices');
    yes(!peers.includes(other.id) && !peers.includes(ext.id), 'no foreign device, not itself');
    yes(!JSON.stringify(r.json).includes(EUDI), 'no anchor');
    eq((await peersOf(f1)).status, 404, 'a person device is no vault device');
  });

  await check('4 rooms: vtrtc with an own device, never dsrtc/nbrtc, never a foreign account', async () => {
    const lExt = await line();
    const lF1 = await line();
    eq((await join(lF1, VTRTC, f1))?.type, 'joined', 'own device in the vault room');
    const j = await join(lExt, VTRTC, ext);
    eq(j?.type, 'joined', 'the extension joins its vault room');
    const lExt2 = await line();
    eq((await join(lExt2, DSRTC, ext))?.reason, 'not_a_member', 'no device-sync room');
    eq((await join(lExt2, NBRTC, ext))?.reason, 'not_a_member', 'no Nest byte room');
    lF1.close(); lExt.close();
    await new Promise((r) => setTimeout(r, 200));
    const lExt3 = await line();
    const lOther = await line();
    eq((await join(lExt3, 'vtrtc:597amvaultfeedplatzhalterBB', ext))?.type, 'joined', 'extension waits in a room');
    eq((await join(lOther, 'vtrtc:597amvaultfeedplatzhalterBB', other))?.reason, 'not_a_member', 'a foreign account is turned away');
  });

  await check('5 it never becomes a person device', async () => {
    const r = await post('/identity/link', await signIdentityLink(ext, EUDI, { device_name: 'Fake' }));
    eq(r.status, 409, 'link refused');
    eq(r.json?.error, 'device_id_is_vault_device', 'with its reason');
  });

  await check('6 removed: out of the list, no peers, no room', async () => {
    eq((await vaultCall('/identity/unlink-vault', f1, EUDI, ext)).status, 200, 'f1 removes it');
    const list = await post('/identity/list', await signIdentityList(f1, EUDI));
    yes(!(list.json?.vault_devices ?? []).some((d) => d.device_id === ext.id), 'gone from the list');
    eq((await peersOf(ext)).status, 404, 'no peers any more');
    const l = await line();
    eq((await join(l, VTRTC, ext))?.reason, 'not_a_member', 'no room any more');
    eq((await vaultCall('/identity/unlink-vault', f1, EUDI, ext)).status, 404, 'a second removal says so');
  });
} finally {
  server.kill('SIGTERM');
}
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
