// 3901a — a house's MLS group of the ts-mls days keeps working on the core
// (card 0.132, card 6.141): the REAL group-manager.ts
// (tests/mls-group-manager-harness.mjs) handed what a device stored while it
// ran ts-mls 1.6.4 — the group record Bob kept and the bag value of Erin's key
// package, from native/shared/generated/vectors/mls-legacy.json.
//
// HOLDS:
//   L1  Bob's ts-mls record in the store: the real decryptApplicationMessage
//       reads the two messages he had skipped before it was stored
//   L2  after that the record stands in the core's form (version byte 1), at
//       the same epoch
//   L3  the line goes on: the real applyIncomingCommit takes the ts-mls add of
//       Erin into the next epoch, and Bob reads Alice in it
//   L4  Erin's ts-mls bag value: the real joinFromWelcome joins with it
//   L5  a ts-mls record opened by a call that writes nothing else (the member
//       list) is stored in the core's form all the same — opened once, never
//       again
//
// Mutant: tests/mutants/tests/mls-legacy-record.smoke.mjs.patch — loadState
//         does not store the opened record: L5 goes red.
//
// Run:  npx tsx tests/mls-legacy-record.smoke.mjs
import { readFileSync } from 'node:fs';
import { gm, base64ToBytes, bytesToBase64, loadMlsGroupRecord, saveMlsGroupRecord, makeExpect } from './mls-group-manager-harness.mjs';

const kp = await import('../src/app/lib/mls/key-package.ts');
const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/mls-legacy.json', import.meta.url), 'utf8'));
const SPACE = v.groupId.replace('aregoland-space:', '');
const hex64 = (h) => bytesToBase64(new Uint8Array(Buffer.from(h, 'hex')));
const t = makeExpect();
const { expect } = t;

const BOB = 4002;
const keep = (registrationId, who) => saveMlsGroupRecord({
  spaceId: SPACE, registrationId,
  encodedState: v.records[who].encodedState, encodedKeyPackage: v.records[who].encodedKeyPackage,
  epoch: v.records[who].epoch, memberCount: v.members.length,
});
await keep(BOB, 'bob');
expect('premise: the stored record is ts-mls\' (protocol version first)', base64ToBytes((await loadMlsGroupRecord(SPACE, BOB)).encodedState)[0], 0);

for (const [i, late] of v.late.entries()) {
  const got = await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: BOB, encodedMessage: hex64(late.hex) });
  expect(`L1 Bob reads skipped message ${i + 1} from his ts-mls record`, got?.plaintext ?? null, late.text);
}
const rec = await loadMlsGroupRecord(SPACE, BOB);
expect('L2 the record now stands in the core\'s form', base64ToBytes(rec.encodedState)[0], 1);
expect('L2 … at the same epoch', rec.epoch, v.records.bob.epoch);

const [c4, addErin, after] = v.line;
expect('L3 Carol\'s next message', (await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: BOB, encodedMessage: hex64(c4.hex) }))?.plaintext ?? null, c4.text);
expect('L3 the ts-mls add of Erin moves the group on', await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: BOB, encodedMessage: hex64(addErin.hex) }), { epoch: addErin.epoch });
expect('L3 Bob reads Alice in the new epoch', (await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: BOB, encodedMessage: hex64(after.hex) }))?.plaintext ?? null, after.text);

const erinKp = hex64(v.erin.keyPackageHex);
kp.storePrivatePackages([{ encodedPublic: erinKp, encodedPrivate: v.erin.bagValue }]);
const joined = await gm.joinFromWelcome({ myDeviceId: v.erin.deviceId, registrationId: 4005, spaceId: SPACE, welcome: hex64(v.erin.welcomeHex), ownKeyPackage: erinKp });
expect('L4 Erin joins with her ts-mls bag value', joined.epoch, addErin.epoch);
expect('L4 … and reads Alice', (await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: 4005, encodedMessage: hex64(after.hex) }))?.plaintext ?? null, after.text);

const ALICE = 4001;
await keep(ALICE, 'alice');
expect('L5 the member list from Alice\'s ts-mls record', (await gm.listGroupMemberIdentities(SPACE, ALICE)).join(), v.members.join());
expect('L5 … and the record stands in the core\'s form after it', base64ToBytes((await loadMlsGroupRecord(SPACE, ALICE)).encodedState)[0], 1);

if (t.failed) { console.log('\n— ts-mls record on the core (3901a) FAILED —'); process.exit(1); }
console.log('\n— ts-mls record on the core (3901a) OK —');
process.exit(0);
