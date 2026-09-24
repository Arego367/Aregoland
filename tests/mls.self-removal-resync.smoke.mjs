// 596d — MLS self-removal in the RESYNC path, driven through the real
// group-manager.ts (1321).
//
// The promise: a device that was removed while it was offline across its own
// Remove commit (so the gap runs into the 596b resync instead of the 596c live
// path) does NOT come back. joinGroupExternal(resync) alone would not notice the
// missing own leaf: it looks for it, finds none (index -1), and what follows is
// no longer ours to decide — with ts-mls 1.6.2 it spins forever (measured, see
// the counter-checks), with another version it could insert a fresh leaf and the
// removed device would silently rejoin, breaking the forward secrecy from 586be.
// resyncFromGroupInfo closes that with the 596d gate before joinGroupExternal:
// own leaf (stable signaturePublicKey) missing from the offered tree → report
// `{ selfRemoved: true }`, no rejoin, nothing persisted, no commit to broadcast.
//
// 1321: this test used to REBUILD the gate on the library
// (ratchetTreeFromExtension + compareKeyPackageToLeafNode) — taking the gate out
// of resyncFromGroupInfo left it green. Every step now runs through the exported
// module functions and the real persistence path (IndexedDB stand-in from
// tests/mls-group-manager-harness.mjs):
//
//   1) Alice bootstraps, adds Bob, adds Clara (3 leaves). Bob does not apply the
//      Clara add — he is offline from here on.
//   2) Alice removes Bob via commitRemoveMembers. Dora (added after Bob, then
//      offline — she missed the Clara add as well) misses it too; Clara applies
//      it via applyIncomingCommit.
//   3) Alice produces the resync GroupInfo via createResyncGroupInfo (tree
//      without Bob).
//   4) Bob gets it via resyncFromGroupInfo → `{ selfRemoved: true }`; his stored
//      record stays exactly where it was (no rejoin persisted).
//   5) Contrast inside the same fact pattern: Dora, a member whose leaf IS in the
//      tree and who is behind across the same remove, resyncs regularly through
//      the same GroupInfo → commit bytes, new epoch. So the gate is not merely
//      firing for everyone. (The regular resync itself is 596b's test,
//      mls.resync-epoch — the two cases split on "own leaf present or not".)
//   6) Alice applies Dora's external commit; Bob's identity is still in nobody's
//      tree afterwards.
//
// Counter-checks run (1321a, 24.09.2026) against src/app/lib/mls/group-manager.ts:
//   * 596d gate removed (`if (!ownLeafPresent) return { selfRemoved: true };`
//     → `void ownLeafPresent;`) → 4) red: Bob's resyncFromGroupInfo never
//     returns — ts-mls' joinGroupExternal gets leaf index -1 and
//     treemath.directPath loops without end (CPU at 100 %, memory growing). The
//     harness watchdog kills it after MLS_GUARD_MS (20 s) with
//     `X HUNG: "group-manager.resyncFromGroupInfo (registrationId 2002)"`,
//     exit 137. Should a ts-mls update turn that loop into a rejoin instead,
//     4) and 6) are the lines that go red.
//   * gate made to fire always (`if (true) return { selfRemoved: true };`) →
//     5) red: Dora is wrongly reported as removed. exit 1.
//   Restored → green.
//
// Run:  npx tsx tests/mls.self-removal-resync.smoke.mjs

import {
  gm, makeDevice, bootstrap, addAndJoin, bytesToBase64, loadMlsGroupRecord,
  persistedState, treeIdentities, makeExpect,
} from './mls-group-manager-harness.mjs';

const t = makeExpect();
const { expect } = t;
const SPACE = 'room-596d-test';

const alice = await makeDevice('alice@aregoland', 2001);
const bob = await makeDevice('bob@aregoland', 2002);
const clara = await makeDevice('clara@aregoland', 2003);
const dora = await makeDevice('dora@aregoland', 2004);

// ── 1) Bootstrap + adds ──────────────────────────────────────────────────────
await bootstrap(alice, SPACE);
await addAndJoin(alice, bob, SPACE);   // Bob is a member, offline from here on
await addAndJoin(alice, dora, SPACE);  // Dora too — she stays behind for the contrast
await addAndJoin(alice, clara, SPACE); // Clara stays in sync

expect('setup: Bob is a leaf in Alice\'s tree',
  treeIdentities((await persistedState(alice, SPACE)).ratchetTree).includes('bob@aregoland'), true);

// ── 2) Alice removes Bob (Bob and Dora miss it) ──────────────────────────────
const removed = await gm.commitRemoveMembers({
  spaceId: SPACE, registrationId: alice.registrationId, removeDeviceIds: ['bob@aregoland'],
});
expect('commitRemoveMembers removed exactly one leaf', removed?.removedCount, 1);
const claraApply = await gm.applyIncomingCommit({
  spaceId: SPACE, registrationId: clara.registrationId, encodedMessage: bytesToBase64(removed.commitBytes),
});
expect('Clara applies the remove and reaches Alice\'s epoch', claraApply, { epoch: removed.newEpoch });

// ── 3) Resync GroupInfo from Alice's current state ───────────────────────────
const gi = await gm.createResyncGroupInfo({ spaceId: SPACE, registrationId: alice.registrationId });
expect('createResyncGroupInfo at Alice\'s epoch', gi?.epoch, removed.newEpoch);

// ── 4) Bob tries to resync → self-removal, no rejoin ─────────────────────────
const bobRecordBefore = await loadMlsGroupRecord(SPACE, bob.registrationId);
const bobResult = await gm.resyncFromGroupInfo({
  spaceId: SPACE, registrationId: bob.registrationId, groupInfo: gi.groupInfo,
});
expect('596d: Bob\'s resync reports self-removal instead of rejoining', bobResult, { selfRemoved: true });
const bobRecordAfter = await loadMlsGroupRecord(SPACE, bob.registrationId);
expect('596d: Bob\'s stored state is untouched (no rejoin persisted)',
  bobRecordAfter?.encodedState === bobRecordBefore?.encodedState, true);

// ── 5) Contrast: Dora's leaf is present → regular resync goes through ────────
const doraResult = await gm.resyncFromGroupInfo({
  spaceId: SPACE, registrationId: dora.registrationId, groupInfo: gi.groupInfo,
});
expect('contrast: Dora (leaf present) resyncs regularly — commit produced',
  !!doraResult && 'commitBytes' in doraResult, true);
expect('contrast: Dora lands one epoch past the GroupInfo',
  doraResult && 'newEpoch' in doraResult ? doraResult.newEpoch : null, removed.newEpoch + 1);

// ── 6) Whatever got broadcast: Bob is in nobody's tree ───────────────────────
if (bobResult && 'commitBytes' in bobResult) {
  // Only reached under the counter-check: the rejoin commit would be broadcast.
  await gm.applyIncomingCommit({
    spaceId: SPACE, registrationId: alice.registrationId, encodedMessage: bytesToBase64(bobResult.commitBytes),
  }).catch(() => null);
}
if (doraResult && 'commitBytes' in doraResult) {
  await gm.applyIncomingCommit({
    spaceId: SPACE, registrationId: alice.registrationId, encodedMessage: bytesToBase64(doraResult.commitBytes),
  });
}
const aliceIds = treeIdentities((await persistedState(alice, SPACE)).ratchetTree);
expect('Bob\'s identity is in no leaf of Alice\'s tree', aliceIds.includes('bob@aregoland'), false);
expect('Alice\'s tree: Alice, Clara, Dora — once each',
  [...aliceIds].sort(), ['alice@aregoland', 'clara@aregoland', 'dora@aregoland']);

if (t.failed) {
  console.log('\n— MLS self-removal resync smoke (596d) FAILED —');
  process.exit(1);
}
console.log('\n— MLS self-removal resync smoke (596d) OK —');
process.exit(0);
