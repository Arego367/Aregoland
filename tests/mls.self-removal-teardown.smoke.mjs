// 596c — MLS self-removal teardown, driven through the real group-manager.ts
// (1321).
//
// The promise: when THIS device is thrown out by a Remove commit it receives
// live, applyIncomingCommit reports `{ selfRemoved: true }` — it neither throws
// (the receiver hook would read a throw as an epoch gap and loop in the 596b
// resync) nor persists the dead state (the old 596c bug kept the subscriber open
// forever). A Remove of ANOTHER member is applied normally.
//
// 1321: this test used to REBUILD the processPrivateMessage callback on the
// library — defusing the detection in applyIncomingCommit left it green. Every
// step now runs through the exported module functions and the real persistence
// path (IndexedDB stand-in from tests/mls-group-manager-harness.mjs):
//
//   1) Alice bootstraps, adds Bob, adds Clara; Bob applies the Clara add via
//      applyIncomingCommit (so he is in sync — the live path, not the resync).
//   2) Alice removes Bob via commitRemoveMembers.
//   3) Bob applies it: no throw, `{ selfRemoved: true }`, his stored state is
//      untouched (the dead epoch is not persisted).
//   4) Clara applies the same commit: `{ epoch }` = Alice's new epoch, stored.
//
// Two bolts carry 3) in applyIncomingCommit, and the counter-checks show it:
//   (a) the processPrivateMessage callback (`selfRemoved = true; return 'reject'`)
//   (b) the belt-and-suspenders check on `groupActiveState.kind ===
//       'removedFromGroup'` after the commit is applied.
// With ts-mls 1.6.2 a removed member's commit is APPLIED (no throw) and yields
// `removedFromGroup`, so each bolt alone still makes 3) hold — the property is
// carried twice, and only taking both out removes it.
//
// Counter-checks run (1321b, 24.09.2026) against src/app/lib/mls/group-manager.ts:
//   * (a) only: the callback's `selfRemoved = true; return 'reject';` replaced by
//     nothing (`accept` for everything) → green; (b) catches it.
//   * (b) only: the `removedFromGroup` check removed → green; (a) catches it.
//   * (a) + (b): → 3) red: Bob gets `{ epoch }` back and his dead state is
//     persisted. exit 1.
//   * the callback's leaf comparison pointed at the wrong leaf (`=== myLeafIndex`
//     → `!== myLeafIndex`) → 4) red: Clara is reported as removed. exit 1.
//   Restored → green.
//
// Run:  npx tsx tests/mls.self-removal-teardown.smoke.mjs

import {
  gm, makeDevice, bootstrap, addAndJoin, bytesToBase64, loadMlsGroupRecord, makeExpect,
} from './mls-group-manager-harness.mjs';

const t = makeExpect();
const { expect } = t;
const SPACE = 'room-596c-test';

const alice = await makeDevice('alice@aregoland', 3001);
const bob = await makeDevice('bob@aregoland', 3002);
const clara = await makeDevice('clara@aregoland', 3003);

// ── 1) Bootstrap + adds, Bob stays in sync ───────────────────────────────────
await bootstrap(alice, SPACE);
await addAndJoin(alice, bob, SPACE);
const addClara = await addAndJoin(alice, clara, SPACE);
const bobSync = await gm.applyIncomingCommit({
  spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: addClara.commit,
});
expect('setup: Bob applies the Clara add and is in sync', bobSync, { epoch: addClara.newEpoch });

// ── 2) Alice removes Bob ─────────────────────────────────────────────────────
const removed = await gm.commitRemoveMembers({
  spaceId: SPACE, registrationId: alice.registrationId, removeDeviceIds: ['bob@aregoland'],
});
expect('commitRemoveMembers removed exactly one leaf', removed?.removedCount, 1);
const removeMsg = bytesToBase64(removed.commitBytes);

// ── 3) Bob receives his own removal live ─────────────────────────────────────
const bobBefore = await loadMlsGroupRecord(SPACE, bob.registrationId);
let bobResult;
let bobThrew = null;
try {
  bobResult = await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: removeMsg });
} catch (err) {
  bobThrew = err?.message ?? String(err);
}
expect('596c: Bob\'s applyIncomingCommit does not throw', bobThrew, null);
expect('596c: Bob gets { selfRemoved: true }', bobResult, { selfRemoved: true });
const bobAfter = await loadMlsGroupRecord(SPACE, bob.registrationId);
expect('596c: Bob\'s dead state is not persisted (record untouched)',
  bobAfter?.encodedState === bobBefore?.encodedState && bobAfter?.epoch === bobBefore?.epoch, true);

// ── 4) Clara: a remove of someone else is applied normally ───────────────────
const claraResult = await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: clara.registrationId, encodedMessage: removeMsg });
expect('Clara applies Bob\'s removal: { epoch } = Alice\'s new epoch', claraResult, { epoch: removed.newEpoch });
expect('Clara\'s stored epoch follows', (await loadMlsGroupRecord(SPACE, clara.registrationId))?.epoch, removed.newEpoch);

if (t.failed) {
  console.log('\n— MLS self-removal teardown smoke (596c) FAILED —');
  process.exit(1);
}
console.log('\n— MLS self-removal teardown smoke (596c) OK —');
process.exit(0);
