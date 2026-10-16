// 3301 (U1b, CEO 3301cv) — in an MLS Haus the group follows a founder who
// continues under another of his own identities, on the REAL group code
// (tests/mls-group-manager-harness.mjs: real group-manager.ts, ts-mls).
//
//   1. The old founder F adds the new identity N, N joins from the Welcome on
//      the same device; the members apply ONE ordinary commit and stand at the
//      same epoch with N in their tree — nobody re-joins.
//   2. A broadcast that does not go out leaves nothing behind: F's group is as
//      before, N has none.
//   2b. The add went out but N cannot join (3347e): F takes N's leaf out again
//      with a second commit; members applying both have no N in their tree,
//      and the call says nothing changed.
//   3. N removes F's leaf; the members apply it; F's local group is gone; the
//      tree is the members and N.
//   4. The group keeps working: N encrypts, both members read it; a member
//      writes, N reads it; F's old state could not.
//
// Runs as:  npx tsx tests/mls-founder-handover.smoke.mjs

import {
  gm, makeDevice, bootstrap, addAndJoin, persistedState, treeIdentities, makeExpect,
  bytesToBase64, loadMlsGroupRecord,
} from './mls-group-manager-harness.mjs';

globalThis.window = globalThis;
globalThis.addEventListener = globalThis.addEventListener ?? (() => {});
globalThis.removeEventListener = globalThis.removeEventListener ?? (() => {});
globalThis.dispatchEvent = globalThis.dispatchEvent ?? (() => true);
globalThis.CustomEvent = globalThis.CustomEvent ?? class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.location = globalThis.location ?? { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };

const { addSuccessorToMlsGroup, removePredecessorFromMlsGroup } = await import('../src/app/lib/mls/auto-switch.ts');

const SPACE = 'space-mls-handover-3301';
const t = makeExpect();
const { expect } = t;

const F = await makeDevice('AC-F', 1001);
const A = await makeDevice('AC-A', 1002);
const B = await makeDevice('AC-B', 1003);
await bootstrap(F, SPACE);
const addA = await addAndJoin(F, A, SPACE);
void addA;
const addB = await addAndJoin(F, B, SPACE);
await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: A.registrationId, encodedMessage: addB.commit });

const epochOf = async (dev) => (await loadMlsGroupRecord(SPACE, dev.registrationId))?.epoch ?? null;
const N = { identity: 'AC-N', registrationId: 1004 };
const from = { deviceId: F.identity, registrationId: F.registrationId };
const to = { deviceId: N.identity, registrationId: N.registrationId };

// 2. first: the broadcast fails — nothing stays.
const fBefore = JSON.stringify(await loadMlsGroupRecord(SPACE, F.registrationId));
const failing = async () => { throw new Error('relay down'); };
expect('2: a failed broadcast says nothing changed', await addSuccessorToMlsGroup({ spaceId: SPACE, from, to, publish: failing }), false);
const fAfter = await loadMlsGroupRecord(SPACE, F.registrationId);
expect('2: F\'s group is as before (epoch, state)', JSON.stringify({ e: fAfter?.epoch, s: fAfter?.encodedState }), JSON.stringify({ e: JSON.parse(fBefore).epoch, s: JSON.parse(fBefore).encodedState }));
expect('2: N has no group', await loadMlsGroupRecord(SPACE, N.registrationId), null);

// 2b. the add is out, the join fails — the leaf goes again (3347e).
{
  const out = [];
  const keep = async (args) => { out.push(args.message); };
  const breakJoin = async () => { throw new Error('join failed'); };
  expect('2b: a failed join after the add says nothing changed', await addSuccessorToMlsGroup({ spaceId: SPACE, from, to, publish: keep, join: breakJoin }), false);
  expect('2b: two commits went out as F (add, then remove)', out.map((m) => [m.kind, m.senderDeviceId]), [['commit', 'AC-F'], ['commit', 'AC-F']]);
  for (const m of [A, B]) {
    for (const c of out) await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: m.registrationId, encodedMessage: c.msg });
  }
  expect('2b: no leaf for N in the members\' tree', treeIdentities((await persistedState(A, SPACE)).ratchetTree).sort(), ['AC-A', 'AC-B', 'AC-F']);
  const e = await epochOf(F);
  expect('2b: F and the members at the same epoch', [await epochOf(A), await epochOf(B)], [e, e]);
  expect('2b: N has no group', await loadMlsGroupRecord(SPACE, N.registrationId), null);
}

// 1.
const sent = [];
const capture = async (args) => { sent.push(args.message); };
expect('1: F adds N and N joins here', await addSuccessorToMlsGroup({ spaceId: SPACE, from, to, publish: capture }), true);
expect('1: one commit went out, as F', sent.map((m) => [m.kind, m.senderDeviceId]), [['commit', 'AC-F']]);
for (const m of [A, B]) {
  const r = await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: m.registrationId, encodedMessage: sent[0].msg });
  expect(`1: ${m.identity} applies it as an ordinary commit`, !!r && 'epoch' in r, true);
}
const e1 = await epochOf(F);
expect('1: all four at the same epoch', [await epochOf(N), await epochOf(A), await epochOf(B)], [e1, e1, e1]);
expect('1: N is in the members\' tree', treeIdentities((await persistedState(A, SPACE)).ratchetTree).sort(), ['AC-A', 'AC-B', 'AC-F', 'AC-N']);

// 3.
sent.length = 0;
expect('3: N removes F\'s leaf', await removePredecessorFromMlsGroup({ spaceId: SPACE, to, fromDeviceId: F.identity, fromRegistrationId: F.registrationId, publish: capture }), true);
expect('3: the remove went out as N', sent.map((m) => [m.kind, m.senderDeviceId]), [['commit', 'AC-N']]);
for (const m of [A, B]) {
  const r = await gm.applyIncomingCommit({ spaceId: SPACE, registrationId: m.registrationId, encodedMessage: sent[0].msg });
  expect(`3: ${m.identity} applies it`, !!r && 'epoch' in r, true);
}
expect('3: F\'s local group is gone', await loadMlsGroupRecord(SPACE, F.registrationId), null);
expect('3: the tree is the members and N', treeIdentities((await persistedState(B, SPACE)).ratchetTree).sort(), ['AC-A', 'AC-B', 'AC-N']);
const e2 = await epochOf(N);
expect('3: same epoch for N and the members', [await epochOf(A), await epochOf(B)], [e2, e2]);

// 4.
const fromN = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: N.registrationId, plaintext: 'von N' });
for (const m of [A, B]) {
  const got = await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: m.registrationId, encodedMessage: bytesToBase64(fromN.messageBytes) });
  expect(`4: ${m.identity} reads N's message`, got?.plaintext, 'von N');
}
const fromA = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: A.registrationId, plaintext: 'von A' });
const nGot = await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: N.registrationId, encodedMessage: bytesToBase64(fromA.messageBytes) });
expect('4: N reads a member\'s message', nGot?.plaintext, 'von A');
let fRead = null;
try { fRead = await gm.decryptApplicationMessage({ spaceId: SPACE, registrationId: F.registrationId, encodedMessage: bytesToBase64(fromA.messageBytes) }); } catch { fRead = null; }
expect('4: F\'s old registration reads nothing', fRead?.plaintext ?? null, null);

if (t.failed) { console.log('\n— MLS founder hand-over FAILED —'); process.exit(1); }
console.log('\n— MLS founder hand-over OK —');
process.exit(0);
