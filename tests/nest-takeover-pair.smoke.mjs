// Smoke (5357, one code since 5927k): the take-over of a paired Nest takes only
// an anchor of the SAME account. Run: node tests/nest-takeover-pair.smoke.mjs
//
// `aregoland-nest-pair` (and the installer after „Neu mit deinem Konto
// verbinden? [J/n]“) on a paired Nest runs the pairing with `onlyAccount` = the
// held eudi_hash (daemon/nest/index.js). `anchorFits` decides whether an arrived
// anchor may link it; an anchor of another account must never link it — the
// Nest passes it over and waits for its own account.

import assert from 'node:assert';
import { anchorFits, sameAccountHash, runNestPairing } from '../daemon/nest/account-pairing.js';

const own = { eudiHash: 'abc123', from: 'dev-own', scannerName: 'Aras', alId: 'AL-1' };
const other = { eudiHash: 'fff999', from: 'dev-other', scannerName: 'Fremd', alId: 'AL-2' };

// 1. First pairing (no onlyAccount): any anchor with an account.
assert.strictEqual(anchorFits(other), true, 'first pairing takes any anchor');
assert.strictEqual(anchorFits({ eudiHash: '' }), false, 'never an anchor without account');
console.log('  ok  first pairing takes any anchor with an account');

// 2. Take-over: own account fits (spelling of the hash ignored), another not.
assert.strictEqual(anchorFits(own, 'ABC123'), true, 'take-over takes the same account');
assert.strictEqual(anchorFits(other, 'abc123'), false, 'another account is never chosen');
console.log('  ok  take-over takes only the anchor of the same account');

// 3. The whole take-over run: the other account's anchor comes FIRST, is passed
//    over, and the Nest links with its own account's anchor after it.
{
  const linked = [];
  const said = [];
  const queue = [other, own];
  const account = await runNestPairing({
    cfg: { serverUrl: 'http://x', wsUrl: 'ws://x', deviceName: 'Nest (t)', pairingPollMs: 1000 },
    identity: await testIdentity(),
    store: { saveAccount() {} },
    log: () => {}, say: (l) => said.push(l),
    onlyAccount: 'abc123',
    keepEveryMs: 60_000,
    register: async () => ({ code: 'K7M2QX', payload: 'p', sealed: 's' }),
    collect: () => ({ next: async () => queue.shift(), close() {} }),
    link: async ({ eudiHash }) => { linked.push(eudiHash); },
    ack: async () => {},
  });
  assert.deepStrictEqual(linked, ['abc123'], 'only the own account was linked');
  assert.strictEqual(account?.eudiHash, 'abc123');
  assert.ok(said.some((l) => l.includes('anderen Kontos')), 'the refused one is named');
  console.log('  ok  take-over passes another account over and links its own');
}

// 4. Empty hashes are never the same account.
assert.strictEqual(sameAccountHash('', ''), false);
assert.strictEqual(sameAccountHash(null, undefined), false);
assert.strictEqual(sameAccountHash('AbC', 'abc'), true);
console.log('  ok  empty hashes are never the same account');

console.log('nest-takeover-pair: all green');

async function testIdentity() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { publicKeyJwk: { kty, crv, x, y }, privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}
