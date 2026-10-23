// 3645 — removing ONE device locks it out of what is sent afterwards.
//
// The bug: ts-mls 1.6.2 put an UpdatePath on a commit only when it covered MORE
// THAN ONE Update or Remove (`> 1` in clientState.js applyProposals). RFC 9420
// §12.4 wants the path for at least one. So the commit our commitRemoveMembers
// sends for a single device went out without a path, the commit secret was zero,
// and the removed device — still holding the old epoch's init secret — could
// derive the new epoch and read what the group sent after its removal. openmls
// refused exactly such a commit (`RequiredPathNotFound`, 3640h). ts-mls 1.6.4
// has `> 0`; package.json pins `^1.6.4`.
//
// This drives the real group-manager (tests/mls-group-manager-harness.mjs):
//   1) Alice founds, Bob and Carol join.
//   2) Alice removes Carol alone through the real commitRemoveMembers.
//   3) Bob applies the commit through the real applyIncomingCommit, Carol's own
//      applyIncomingCommit reports selfRemoved.
//   4) Carol opens the commit with her pre-removal keys (it is sealed under the
//      old epoch) and it must carry an UpdatePath. (ts-mls keeps a removed
//      device on its old epoch, so reading a later message through the library
//      would stay locked either way — the path is the property itself.)
//   5) Bob reads Alice's next message (the group still works).
//
// Measured 23.10.2026 (3645a): green on ts-mls 1.6.4. With the installed
// clientState.js line put back to `> 1` (the 1.6.2 condition) step 4 goes red:
// the commit carries no path.
// Mutant: tests/mutants/tests/mls-remove-one-device.smoke.mjs.patch — the leaf
// match in commitRemoveMembers switched off, Carol is never removed → red.
//
// Run:  npx tsx tests/mls-remove-one-device.smoke.mjs

import {
  gm, mls, makeDevice, bootstrap, addAndJoin, persistedState, bytesToBase64, base64ToBytes, makeExpect,
} from './mls-group-manager-harness.mjs';
import { DEFAULT_MLS_CIPHERSUITE_NAME } from '../src/app/lib/mls/ciphersuite.ts';
import { unprotectPrivateMessage } from 'ts-mls/messageProtection.js';

const t = makeExpect();
const { expect } = t;
const SPACE = 'room-3645';
const impl = await mls.getCiphersuiteImpl(mls.getCiphersuiteFromName(DEFAULT_MLS_CIPHERSUITE_NAME));

const alice = await makeDevice('alice@aregoland', 3001);
const bob = await makeDevice('bob@aregoland', 3002);
const carol = await makeDevice('carol@aregoland', 3003);

// 1) Group of three.
await bootstrap(alice, SPACE);
const toBob = await addAndJoin(alice, bob, SPACE);
const toCarol = await addAndJoin(alice, carol, SPACE);
await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: toCarol.commit });
// Bob already sat in the epoch the first add produced (he joined from its Welcome).
void toBob;

const carolBefore = await persistedState(carol, SPACE);
expect('premise: Carol sits in the group before the removal', carolBefore !== null, true);

// 2) Remove Carol alone.
const removed = await gm.commitRemoveMembers({
  spaceId: SPACE, registrationId: alice.registrationId, removeDeviceIds: [carol.identity],
});
expect('commitRemoveMembers removes exactly one device', removed?.removedCount ?? null, 1);

if (removed) {
  const commit = bytesToBase64(removed.commitBytes);

  // 3) Bob follows, Carol's real path sees herself removed.
  const bobApplied = await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: commit });
  expect('Bob applies the removal into the new epoch', bobApplied?.epoch ?? null, removed.newEpoch);
  const carolApplied = await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: carol.registrationId, encodedMessage: commit });
  expect('Carol\'s own applyIncomingCommit reports selfRemoved', carolApplied, { selfRemoved: true });

  const after = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: alice.registrationId, plaintext: 'nach dem Entfernen' });

  // 4) The commit itself. It is sealed under the OLD epoch, so Carol's
  //    pre-removal keys open it — exactly what the removed device can do. It
  //    must carry an UpdatePath: without one the commit secret is zero and the
  //    new epoch follows from the old init secret Carol still holds.
  const [commitMsg] = mls.decodeMlsMessage(base64ToBytes(commit), 0);
  let opened = null;
  try {
    opened = await unprotectPrivateMessage(
      carolBefore.keySchedule.senderDataSecret, commitMsg.privateMessage, carolBefore.secretTree,
      carolBefore.ratchetTree, carolBefore.groupContext, mls.defaultKeyRetentionConfig, impl,
    );
  } catch (err) {
    expect('Carol\'s old epoch opens the removal commit', err?.message ?? String(err), 'opened');
  }
  const framed = opened?.content?.content;
  expect('premise: what Carol opened is the removal commit', framed?.contentType, 'commit');
  expect('the removal commit of ONE device carries an UpdatePath (RFC 9420 §12.4)', framed?.commit?.path !== undefined, true);

  // 5) The group still works for the rest.
  const bobRead = await gm.decryptApplicationMessage({
    spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: bytesToBase64(after.messageBytes),
  });
  expect('Bob reads Alice\'s message after the removal', bobRead?.plaintext ?? null, 'nach dem Entfernen');
}

if (t.failed) { console.log('\n— remove one device (3645) FAILED —'); process.exit(1); }
console.log('\n— remove one device (3645) OK —');
process.exit(0);
