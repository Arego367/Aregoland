// Smoke test for 3005j — a sealed SDP/ICE that the key we hold cannot open
// waits for the new key instead of being dropped.
//
// Seen on dev: B hangs up and rejoins while A stays. A rotates its call key at
// B's leave (and since 3005 B takes a fresh key per join); A's offer and the
// new key land in the same second. When the offer came first, B held A's old
// key, `resolveIncoming` failed to unseal and DROPPED the offer — it buffered
// only when no key existed at all. B never answered: 2 of 3 rejoins stayed
// „1" for good.
//
// Run: `npx tsx tests/call-signal-stale-key.smoke.mjs`.

import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const { SpaceCallManager, SEALED_SIGNAL_MAX_AGE_MS } = await import('../src/app/lib/space-call-manager.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}
const key = () => crypto.getRandomValues(new Uint8Array(32));
const noop = () => {};
const callbacks = new Proxy({}, { get: () => noop });

const oldKey = key();
const newKey = key();

// A seals its offer with the rotated key.
const a = new SpaceCallManager(callbacks);
a.e2ee = { loadOwnKey: async () => newKey };
const sealed = await a.sealOutgoing('v=0 offer-sdp');
ok(sealed && typeof sealed === 'object', 'A seals the offer');

// B still holds A's old key.
let peerKey = oldKey;
const b = new SpaceCallManager(callbacks);
b.e2ee = { loadPeerKey: async () => peerKey };
const handled = [];
b.queueSdp = (msg) => { handled.push(msg); };

const offer = { type: 'space_call_sdp', fromId: 'A', sdpType: 'offer', sealedSdp: sealed };
const first = await b.resolveIncoming('A', offer.sealedSdp, undefined);
ok(first === 'buffer', 'stale key: the offer is buffered, not dropped [core]');
if (first === 'buffer') b.bufferSealedSignal(offer);

// The rotated key lands → the key-change flush hands the offer on.
peerKey = newKey;
b.flushPendingSealedSignals();
ok(handled.length === 1 && handled[0] === offer, 'key change: the buffered offer is handled [core]');
const second = await b.resolveIncoming('A', offer.sealedSdp, undefined);
ok(second && second.text === 'v=0 offer-sdp', 'with the new key the offer opens');

// No key at all: buffered as before.
peerKey = null;
ok(await b.resolveIncoming('A', offer.sealedSdp, undefined) === 'buffer', 'no key yet: buffered as before');

// A signal no key opens dies at the first flush after its time.
handled.length = 0;
b.pendingSealedSignals = [{ msg: offer, at: Date.now() - SEALED_SIGNAL_MAX_AGE_MS - 1 }];
b.flushPendingSealedSignals();
ok(handled.length === 0 && b.pendingSealedSignals.length === 0, 'too old: dropped at the flush');

// Plain text (E2EE off) passes unchanged.
const plain = await b.resolveIncoming('A', undefined, 'v=0 plain');
ok(plain && plain.text === 'v=0 plain', 'plain text still passes');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
