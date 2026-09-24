// 596b — MLS epoch reconciliation (tree resync after a missed commit), driven
// through the real group-manager.ts (1321).
//
// The promise: a device that missed a commit catches up by External Commit and
// picks up the membership it missed — as the SAME member: its old leaf is found
// at the stable signaturePublicKey and replaced, never left standing beside a
// new one. Our share is in resyncFromGroupInfo: the original KeyPackage from the
// record, signaturePrivateKey from the state, init/hpke private halves empty,
// `joinGroupExternal(…, resync: true, …)`; and in createResyncGroupInfo: public
// tree + external_pub, no private state.
//
// This is the case where the own leaf IS still in the tree. The case where it is
// missing (removed during the gap) is 596d's, tests/mls.self-removal-resync —
// the same function, split on that one question, so neither test can pass by
// the other's answer.
//
// Every step runs through the exported module functions and the real
// persistence path (IndexedDB stand-in from tests/mls-group-manager-harness.mjs):
//
//   1) Alice bootstraps and adds Bob.
//   2) Alice adds Clara — Bob MISSES that commit. He cannot read the new epoch.
//   3) Alice produces the resync GroupInfo (createResyncGroupInfo): it carries
//      external_pub + ratchet_tree and no private state.
//   4) A GroupInfo that is not ahead of Bob is ignored (null, nothing done).
//   5) Bob resyncs (resyncFromGroupInfo): commit bytes, one epoch past the
//      GroupInfo; his tree now knows Clara and holds Bob exactly ONCE.
//   6) Alice and Clara apply Bob's external commit and reach his epoch; Alice's
//      tree holds Bob exactly once too.
//   7) Alice sends in the new epoch — Bob reads it.
//
// Counter-checks run (1321d, 24.09.2026) against src/app/lib/mls/group-manager.ts:
//   * leaf re-finding off (`joinGroupExternal(…, true, impl)` → `false`): the old
//     leaf is not found and stays → 5) red: Bob twice in his own tree; 6) red:
//     Bob twice in Alice's tree. exit 1.
//   * a fresh KeyPackage in place of the recorded one (so the old leaf cannot be
//     matched) → 5) red: resync reports `{ selfRemoved: true }` (596d gate) and
//     Bob does not catch up. exit 1.
//   * 596d gate made to fire always → 5) red, the same. exit 1.
//   Restored → green.
//
// Run:  npx tsx tests/mls.resync-epoch.smoke.mjs

import {
  gm, mls, makeDevice, bootstrap, addAndJoin, bytesToBase64, base64ToBytes, persistedState,
  treeIdentities, makeExpect,
} from './mls-group-manager-harness.mjs';

const t = makeExpect();
const { expect } = t;
const SPACE = 'room-596b-test';

const alice = await makeDevice('alice@aregoland', 5001);
const bob = await makeDevice('bob@aregoland', 5002);
const clara = await makeDevice('clara@aregoland', 5003);

const count = (ids, id) => ids.filter((x) => x === id).length;
const epochOf = async (dev) => Number((await persistedState(dev, SPACE)).groupContext.epoch);

// ── 1) Alice + Bob ───────────────────────────────────────────────────────────
await bootstrap(alice, SPACE);
const addBob = await addAndJoin(alice, bob, SPACE);
expect('setup: Alice & Bob in the same epoch', await epochOf(bob), addBob.newEpoch);

// ── 2) Alice adds Clara — Bob misses it ──────────────────────────────────────
const addClara = await addAndJoin(alice, clara, SPACE);
expect('Bob is one epoch behind', [await epochOf(bob), await epochOf(alice)], [addBob.newEpoch, addBob.newEpoch + 1]);
expect('Bob\'s tree does not know Clara yet',
  treeIdentities((await persistedState(bob, SPACE)).ratchetTree).includes('clara@aregoland'), false);
{
  const pre = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: alice.registrationId, plaintext: 'before-resync' });
  const preMsg = bytesToBase64(pre.messageBytes);
  const claraPre = await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: clara.registrationId, encodedMessage: preMsg });
  expect('Clara (in sync) reads the new epoch', claraPre?.plaintext, 'before-resync');
  let bobPre = null;
  try {
    bobPre = (await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: preMsg }))?.plaintext ?? null;
  } catch { bobPre = null; }
  expect('Bob (behind) cannot read the new epoch before the resync', bobPre, null);
}

// ── 3) Resync GroupInfo from Alice ───────────────────────────────────────────
const gi = await gm.createResyncGroupInfo({ spaceId: SPACE, registrationId: alice.registrationId });
expect('createResyncGroupInfo at Alice\'s epoch', gi?.epoch, addClara.newEpoch);
{
  const [msg] = mls.decodeMlsMessage(base64ToBytes(gi.groupInfo), 0);
  const groupInfo = msg.groupInfo;
  const extTypes = groupInfo.extensions.map((e) => e.extensionType);
  expect('GroupInfo carries external_pub + ratchet_tree',
    extTypes.includes('external_pub') && extTypes.includes('ratchet_tree'), true);
  expect('GroupInfo leaks no private state',
    ['signaturePrivateKey', 'keySchedule', 'secretTree', 'privatePath'].some((k) => k in groupInfo), false);
}

// ── 4) A GroupInfo that is not ahead is ignored ──────────────────────────────
{
  const bobOwn = await gm.createResyncGroupInfo({ spaceId: SPACE, registrationId: bob.registrationId });
  expect('resync with a GroupInfo not ahead of Bob: null',
    await gm.resyncFromGroupInfo({ spaceId: SPACE, registrationId: bob.registrationId, groupInfo: bobOwn.groupInfo }), null);
}

// ── 5) Bob catches up ────────────────────────────────────────────────────────
const res = await gm.resyncFromGroupInfo({ spaceId: SPACE, registrationId: bob.registrationId, groupInfo: gi.groupInfo });
expect('Bob\'s resync produces a commit to broadcast', !!res && 'commitBytes' in res, true);
expect('Bob lands one epoch past the GroupInfo', res && 'newEpoch' in res ? res.newEpoch : res, gi.epoch + 1);
const bobIds = treeIdentities((await persistedState(bob, SPACE)).ratchetTree);
expect('Bob\'s tree now knows Clara (missed membership caught up)', bobIds.includes('clara@aregoland'), true);
expect('Bob\'s tree holds Bob exactly once (old leaf replaced, not duplicated)', count(bobIds, 'bob@aregoland'), 1);

// ── 6) Alice & Clara apply Bob's external commit ─────────────────────────────
if (res && 'commitBytes' in res) {
  const ext = bytesToBase64(res.commitBytes);
  expect('Alice applies Bob\'s external commit', await gm.applyIncomingCommit({
    spaceId: SPACE, registrationId: alice.registrationId, encodedMessage: ext,
  }), { epoch: res.newEpoch });
  expect('Clara applies Bob\'s external commit', await gm.applyIncomingCommit({
    spaceId: SPACE, registrationId: clara.registrationId, encodedMessage: ext,
  }), { epoch: res.newEpoch });
  const aliceIds = treeIdentities((await persistedState(alice, SPACE)).ratchetTree);
  expect('Alice\'s tree holds Bob exactly once', count(aliceIds, 'bob@aregoland'), 1);

  // ── 7) Bob reads again ─────────────────────────────────────────────────────
  const secret = 'After the resync — Bob is back in step (596b)';
  const sent = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: alice.registrationId, plaintext: secret });
  const got = await gm.decryptApplicationMessage({
    spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: bytesToBase64(sent.messageBytes),
  });
  expect('Bob decrypts the new epoch after the resync', got?.plaintext, secret);
}

if (t.failed) {
  console.log('\n— MLS resync epoch smoke (596b) FAILED —');
  process.exit(1);
}
console.log('\n— MLS resync epoch smoke (596b) OK —');
process.exit(0);
