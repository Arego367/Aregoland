// 586be — MLS remove path (forward secrecy when a member is removed), driven
// through the real group-manager.ts (1321).
//
// The promise: from the Remove commit on, the removed device can no longer read
// along — and it is the RIGHT device that is removed. The cryptographic property
// comes from ts-mls; our share is commitRemoveMembers' deviceId → leafIndex
// mapping (basic-credential identity scan, leafIndex = node index / 2). That is
// where the wrong leaf could be hit, and the old test, which computed the leaf
// itself and called createCommit directly, would not have noticed.
//
// Every step runs through the exported module functions and the real
// persistence path (IndexedDB stand-in from tests/mls-group-manager-harness.mjs):
//
//   1) Alice bootstraps, adds Bob, Clara, Dora (4 leaves, so a shifted index
//      lands on a real member); everybody applies every add.
//   2) Alice removes Bob via commitRemoveMembers(['bob@aregoland']): one leaf,
//      Alice's tree now holds exactly Alice, Clara, Dora.
//   3) Clara and Dora apply the commit and reach Alice's epoch; Bob gets
//      `{ selfRemoved: true }` (and keeps his old state).
//   4) Alice sends in the new epoch: Clara and Dora read it, Bob — with the
//      state he still holds — cannot.
//   5) A deviceId that is no leaf is skipped: commitRemoveMembers returns null.
//
// Counter-checks run (1321c, 24.09.2026) against src/app/lib/mls/group-manager.ts:
//   * leaf mapping shifted (`removeLeafIndices.push(i >> 1)` →
//     `push((i >> 1) + 1)`, hits Clara instead of Bob) → 2) red: Alice's tree
//     keeps Bob; 3) red: Clara is the one removed, Bob applies normally; 4) red:
//     Bob reads the new epoch. exit 1.
//   * mapping by node index instead of leaf index (`push(i)`) → red: Bob's node
//     index 2 read as leaf index 2 is Clara — same five reds. exit 1.
//   Restored → green.
//
// Run:  npx tsx tests/mls.remove-forward-secrecy.smoke.mjs

import {
  gm, makeDevice, bootstrap, addAndJoin, bytesToBase64, persistedState, treeIdentities, makeExpect,
} from './mls-group-manager-harness.mjs';

const t = makeExpect();
const { expect } = t;
const SPACE = 'room-586be-test';

const alice = await makeDevice('alice@aregoland', 4001);
const bob = await makeDevice('bob@aregoland', 4002);
const clara = await makeDevice('clara@aregoland', 4003);
const dora = await makeDevice('dora@aregoland', 4004);

const apply = (dev, encodedMessage) =>
  gm.applyIncomingCommit({ spaceId: SPACE, registrationId: dev.registrationId, encodedMessage });

// ── 1) Four members, all in sync ─────────────────────────────────────────────
await bootstrap(alice, SPACE);
await addAndJoin(alice, bob, SPACE);
const addClara = await addAndJoin(alice, clara, SPACE);
await apply(bob, addClara.commit);
const addDora = await addAndJoin(alice, dora, SPACE);
await apply(bob, addDora.commit);
await apply(clara, addDora.commit);
const setupEpochs = [];
for (const d of [alice, bob, clara, dora]) setupEpochs.push(Number((await persistedState(d, SPACE)).groupContext.epoch));
expect('setup: all four in the same epoch', setupEpochs, [addDora.newEpoch, addDora.newEpoch, addDora.newEpoch, addDora.newEpoch]);

// ── 2) Alice removes Bob ─────────────────────────────────────────────────────
const removed = await gm.commitRemoveMembers({
  spaceId: SPACE, registrationId: alice.registrationId, removeDeviceIds: ['bob@aregoland'],
});
expect('commitRemoveMembers: one leaf removed', removed?.removedCount, 1);
expect('commitRemoveMembers: epoch advanced', removed?.newEpoch, addDora.newEpoch + 1);
expect('Alice\'s tree holds exactly Alice, Clara, Dora — Bob is the one gone',
  treeIdentities((await persistedState(alice, SPACE)).ratchetTree).sort(),
  ['alice@aregoland', 'clara@aregoland', 'dora@aregoland']);

// ── 3) The commit reaches everybody ──────────────────────────────────────────
const removeMsg = bytesToBase64(removed.commitBytes);
expect('Clara applies the remove: Alice\'s epoch', await apply(clara, removeMsg), { epoch: removed.newEpoch });
expect('Dora applies the remove: Alice\'s epoch', await apply(dora, removeMsg), { epoch: removed.newEpoch });
expect('Bob applies the remove: he is the one removed', await apply(bob, removeMsg).catch((e) => e?.message), { selfRemoved: true });

// ── 4) Forward secrecy: new epoch, Bob no longer reads ───────────────────────
const secret = 'After Bob\'s removal — for remaining members only (586be)';
const sent = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: alice.registrationId, plaintext: secret });
const sentMsg = bytesToBase64(sent.messageBytes);
const read = async (dev) => {
  try {
    const r = await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: dev.registrationId, encodedMessage: sentMsg });
    return r?.plaintext ?? null;
  } catch {
    return null;
  }
};
expect('Clara decrypts the new epoch', await read(clara), secret);
expect('Dora decrypts the new epoch', await read(dora), secret);
expect('Bob (removed) cannot decrypt the new epoch', await read(bob), null);

// ── 5) Unknown device is skipped ─────────────────────────────────────────────
expect('removing a deviceId that is no leaf: null (nothing committed)',
  await gm.commitRemoveMembers({ spaceId: SPACE, registrationId: alice.registrationId, removeDeviceIds: ['nobody@aregoland'] }),
  null);

if (t.failed) {
  console.log('\n— MLS remove forward secrecy smoke (586be) FAILED —');
  process.exit(1);
}
console.log('\n— MLS remove forward secrecy smoke (586be) OK —');
process.exit(0);
