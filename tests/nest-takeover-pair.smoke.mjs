// Smoke (5357): the take-over of a paired Nest by Code S takes only an anchor of
// the SAME account. Run: node tests/nest-takeover-pair.smoke.mjs
//
// The Nest's `aregoland-nest-pair` on a paired Nest runs the pairing with
// `onlyAccount` = the held eudi_hash (daemon/nest/index.js). `pickAnchor` decides
// which arrived anchor the typed Code A picks; an anchor of another account must
// never be chosen, even when its Code A is typed.

import assert from 'node:assert';
import { pickAnchor, sameAccountHash } from '../daemon/nest/account-pairing.js';

const own = { codeA: 'K7M2QX', eudiHash: 'abc123', from: 'dev-own' };
const other = { codeA: 'P3R4ST', eudiHash: 'fff999', from: 'dev-other' };
const anchors = [other, own];

// 1. First pairing (no onlyAccount): any anchor whose code is typed.
assert.strictEqual(pickAnchor(anchors, 'p3r4st').anchor, other, 'first pairing takes the typed anchor');
console.log('  ok  first pairing takes any typed anchor');

// 2. Take-over: own account's code → own anchor (case and spaces ignored).
const p2 = pickAnchor(anchors, ' k7m2qx ', 'ABC123');
assert.strictEqual(p2.anchor, own, 'take-over takes the same account');
assert.strictEqual(p2.foreign, false);
console.log('  ok  take-over takes the anchor of the same account');

// 3. Take-over: the other account's code → nothing chosen, marked foreign.
const p3 = pickAnchor(anchors, 'P3R4ST', 'abc123');
assert.strictEqual(p3.anchor, null, 'another account is never chosen');
assert.strictEqual(p3.foreign, true, 'and it is named as foreign');
console.log('  ok  take-over refuses the anchor of another account');

// 4. A wrong code: nothing, not foreign (the person may type again).
const p4 = pickAnchor(anchors, 'ZZZZZZ', 'abc123');
assert.deepStrictEqual(p4, { anchor: null, foreign: false });
console.log('  ok  a wrong code picks nothing');

// 5. Empty hashes are never the same account.
assert.strictEqual(sameAccountHash('', ''), false);
assert.strictEqual(sameAccountHash(null, undefined), false);
assert.strictEqual(sameAccountHash('AbC', 'abc'), true);
console.log('  ok  empty hashes are never the same account');

console.log('nest-takeover-pair: all green');
