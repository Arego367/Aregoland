// The node's admission check (cover 3299, card 6.71/6.73).
//
// Checked with a key pair of the run's own (the real private key is on the
// app server only), signed by the SERVER's own signer
// (signaling-server/space-admission.js), so the two canonical strings cannot
// drift apart unnoticed:
//   1. a fresh ticket for this house and device passes;
//   2. run out, another house, another device, a changed field, a signature
//      from another key, junk → refused;
//   3. the SFU request: with a valid ticket the node issues a LiveKit token;
//      without one, or with a ticket for someone else, it answers
//      `admission_required` and issues none;
//   4. the pinned key is the one made on the app server (3299o).
//
// Run: node daemon/admission.smoke.mjs

import { mkdirSync, rmSync } from 'fs';
import { webcrypto } from 'crypto';
import { verifyAdmission, SPACE_ADMISSION_KEYS } from './admission.js';
import { createHandlers } from './handlers.js';
import { openDaemonStore } from './store.js';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

const { subtle } = webcrypto;
async function keyPair() {
  const k = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pkcs8 = Buffer.from(await subtle.exportKey('pkcs8', k.privateKey)).toString('base64');
  const { kty, crv, x, y } = await subtle.exportKey('jwk', k.publicKey);
  return { pkcs8, jwk: { kty, crv, x, y } };
}
const ours = await keyPair();
const other = await keyPair();

// The server's signer, under the run's own key.
process.env.SPACE_ADMISSION_SIGNING_KEY = ours.pkcs8;
const server = await import('../signaling-server/space-admission.js');
const KEYS = [ours.jwk];
const SPACE = 'sp-node-house';
const DEVICE = 'dev-member-1';
const ticket = await server.signAdmission({ space_id: SPACE, device_id: DEVICE });

await check('1. a fresh ticket for this house and device passes', async () => {
  eq(await verifyAdmission(ticket, { spaceId: SPACE, deviceId: DEVICE, keys: KEYS }), true, 'valid');
});

await check('2. run out, foreign house, foreign device, changed, foreign key, junk → refused', async () => {
  eq(await verifyAdmission(ticket, { spaceId: SPACE, deviceId: DEVICE, keys: KEYS, nowMs: ticket.exp + 1 }), false, 'run out');
  eq(await verifyAdmission(ticket, { spaceId: 'sp-other', deviceId: DEVICE, keys: KEYS }), false, 'foreign house');
  eq(await verifyAdmission(ticket, { spaceId: SPACE, deviceId: 'dev-other', keys: KEYS }), false, 'foreign device');
  eq(await verifyAdmission({ ...ticket, exp: ticket.exp + 3600_000 }, { spaceId: SPACE, deviceId: DEVICE, keys: KEYS }), false, 'longer exp, same signature');
  eq(await verifyAdmission(ticket, { spaceId: SPACE, deviceId: DEVICE, keys: [other.jwk] }), false, 'signature from another key');
  for (const junk of [null, 'x', {}, { ...ticket, v: 2 }, { ...ticket, signature: '' }, { ...ticket, signature: '%%%' }]) {
    eq(await verifyAdmission(junk, { spaceId: SPACE, deviceId: DEVICE, keys: KEYS }), false, `junk ${JSON.stringify(junk).slice(0, 30)}`);
  }
});

await check('3. the SFU request: token with a valid ticket, admission_required without', async () => {
  const dir = smokeDbPath('daemon-admission-smoke');
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  mkdirSync(dir, { recursive: true });
  const store = openDaemonStore(dir);
  const livekit = { url: 'wss://knoten.example', apiUrl: 'http://livekit:7880', apiKey: 'k', apiSecret: 'super-geheim-nur-lokal-1234567890', sfuThreshold: 6, tokenTtlSeconds: 600 };
  const handlers = createHandlers({ store, storage: null, log: () => {}, livekit, spaceId: SPACE, admissionKeys: KEYS });
  const ask = async (admission, identity = DEVICE) => {
    const sent = [];
    await handlers.dispatch({ type: 'space_call_sfu_token_request', spaceId: SPACE, identity, requestId: 'r1', ...(admission !== undefined ? { admission } : {}) }, (f) => sent.push(f));
    return sent[0];
  };
  const okAnswer = await ask(ticket);
  if (!okAnswer?.token || okAnswer.error) throw new Error(`no token with a valid ticket: ${JSON.stringify(okAnswer)}`);
  eq((await ask(undefined))?.error, 'admission_required', 'without ticket');
  eq((await ask(ticket, 'dev-other'))?.error, 'admission_required', 'ticket of another device');
  eq((await ask(ticket))?.token ? 'token' : 'none', 'token', 'again with the ticket');
  const foreignHouse = createHandlers({ store, storage: null, log: () => {}, livekit, spaceId: 'sp-other', admissionKeys: KEYS });
  const sent = [];
  await foreignHouse.dispatch({ type: 'space_call_sfu_token_request', spaceId: SPACE, identity: DEVICE, requestId: 'r2', admission: ticket }, (f) => sent.push(f));
  eq(sent[0]?.error, 'admission_required', 'a node of another house');
  try { store.close?.(); } catch {}
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
});

await check('4. the pinned key is the one made on the app server (3299o)', async () => {
  eq(SPACE_ADMISSION_KEYS.map((k) => k.x), ['Uyd-BrMLNt8F42ODqir1heY2x05PpSsQv2NTe-CTl0s'], 'x');
});

console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
