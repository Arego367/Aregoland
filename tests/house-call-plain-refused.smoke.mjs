// Smoke test for 3887 — a house call never runs its setup in plain text.
//
// Card 0.134.6 „Findings" (1): the house call took a PLAIN SDP from a peer
// even with its E2EE on, and `join` without E2EE hooks sent its own SDP/ICE
// plain over the server (they carry the device's IP addresses). Now: `join`
// without the hooks does not start, nothing is sealed without them, and a
// plain SDP the server slips in never reaches the call.
//
// Run: `npx tsx tests/house-call-plain-refused.smoke.mjs`.

import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

let opened = 0;
globalThis.WebSocket = class { constructor() { opened++; } send() {} close() {} };

const { SpaceCallManager } = await import('../src/app/lib/space-call-manager.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}
const noop = () => {};
const errors = [];
const callbacks = new Proxy({}, { get: (_, k) => (k === 'onError' ? (e) => errors.push(e.code) : noop) });

// 1. join without E2EE hooks: refused before anything opens.
const m = new SpaceCallManager(callbacks);
let acquired = 0;
m.media = new Proxy({ acquire: async () => { acquired++; }, getStream: () => null }, { get: (t, k) => t[k] ?? noop });
await m.join('space-1', 'AL-ME', 'audio', undefined).catch(noop);
ok(errors.includes('no_e2ee'), 'join without E2EE: the error no_e2ee is told');
ok(acquired === 0 && opened === 0, 'join without E2EE: no microphone, no signaling line');
ok(m.getState() === 'idle', 'join without E2EE: the call stays idle');

// 2. Without hooks nothing is sealed — and so nothing is sent.
ok(await m.sealOutgoing('v=0 sdp') === null, 'no hooks: no sealed signal (and no plain one)');

// 3. A plain SDP the server slips into an E2EE call never reaches it [core].
const b = new SpaceCallManager(callbacks);
b.e2ee = { loadPeerKey: async () => new Uint8Array(32).fill(1) };
let reached = 0;
b.resolveIncoming = ((orig) => async (...args) => { reached++; return orig.apply(b, args); })(b.resolveIncoming);
await b.handleSdp({ type: 'space_call_sdp', fromId: 'AL-B', sdpType: 'offer', sdp: 'v=0\r\nc=IN IP4 203.0.113.9\r\n' });
ok(reached === 0 && b.meshPeers.size === 0, 'a plain offer is refused by the reader, no peer is built');
ok(await b.resolveIncoming('AL-B', undefined) === null, 'nothing sealed: nothing taken');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
