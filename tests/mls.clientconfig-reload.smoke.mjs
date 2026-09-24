// 381g regression: clientConfig must be re-attached after the persist reload.
//
// Bug (381c/e/g): in the browser the founder bootstraps its group, persists the
// state (encodeGroupState → IndexedDB) and loads it again for the member add
// (decodeGroupState → commitAddMembers → createCommit). `decodeGroupState` does
// NOT serialise the ts-mls `clientConfig` (it holds runtime functions: authService,
// keyPackageEqualityConfig, lifetimeConfig …). So the reloaded state has
// `clientConfig === undefined`, createCommit throws `Cannot read properties of
// undefined (reading 'keyPackageEqualityConfig')`, the add commit fails silently
// (catch in SpacesScreen) → no Welcome, the member never joins.
//
// Fix (group-manager.ts `loadState`): re-attach `defaultClientConfig` after
// decodeGroupState.
//
// 1321: this test used to REBUILD that re-attach on top of ts-mls — taking the
// line out of group-manager.ts left it green. It now drives exactly the flow the
// bug lived in, through the real module and its real persistence path (IndexedDB
// stand-in from tests/mls-group-manager-harness.mjs): bootstrapGroup persists →
// commitAddMembers reloads via loadState and commits → joinFromWelcome. Then one
// application message each way, because encrypt/decrypt reload through loadState
// as well.
//
//   0) Premise: decodeGroupState really yields no clientConfig. If ts-mls ever
//      starts serialising it, this goes red and the counter-check below would no
//      longer prove anything — then this test needs a new look, not a pass.
//   1) Real bootstrapGroup → real commitAddMembers: Welcome is produced.
//   2) Bob joins via real joinFromWelcome into the same epoch.
//   3) Alice encrypts, Bob decrypts (both reload from the store).
//
// Counter-check run (1321e, 24.09.2026): in group-manager.ts `loadState` the
// line `const state = { ...raw, clientConfig: defaultClientConfig(mls) }` replaced
// by `const state = raw` → 1) goes red with
// `Cannot read properties of undefined (reading 'keyPackageEqualityConfig')`,
// exit 1. Restored → green.
//
// Run:  npx tsx tests/mls.clientconfig-reload.smoke.mjs

import {
  gm, mls, makeDevice, bootstrap, bytesToBase64, base64ToBytes, loadMlsGroupRecord, makeExpect,
} from './mls-group-manager-harness.mjs';

const t = makeExpect();
const { expect } = t;
const SPACE = 'room-381g';

const alice = await makeDevice('alice@aregoland', 1001);
const bob = await makeDevice('bob@aregoland', 1002);

// 0) Premise
await bootstrap(alice, SPACE);
{
  const rec = await loadMlsGroupRecord(SPACE, alice.registrationId);
  const [raw] = mls.decodeGroupState(base64ToBytes(rec.encodedState), 0);
  expect('premise: decodeGroupState yields a state WITHOUT clientConfig', raw.clientConfig === undefined, true);
}

// 1) Add through the real module — this is where 381g failed.
let add = null;
try {
  add = await gm.commitAddMembers({ spaceId: SPACE, registrationId: alice.registrationId, addKeyPackages: [bob.keyPackage] });
  expect('commitAddMembers after persist reload: Welcome produced', !!add.welcomeBytes, true);
} catch (err) {
  expect('commitAddMembers after persist reload does not throw', err?.message ?? String(err), 'no error');
}

// 2) Bob joins.
if (add?.welcomeBytes) {
  const joined = await gm.joinFromWelcome({
    myDeviceId: bob.identity,
    registrationId: bob.registrationId,
    spaceId: SPACE,
    welcome: bytesToBase64(add.welcomeBytes),
    ownKeyPackage: bob.keyPackage,
  });
  expect('Bob joins into the same epoch', Number(joined.state.groupContext.epoch), add.newEpoch);

  // 3) One message across, both sides reloading through loadState.
  const sent = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: alice.registrationId, plaintext: 'hallo 381g' });
  const got = await gm.decryptApplicationMessage({
    spaceId: SPACE, registrationId: bob.registrationId, encodedMessage: bytesToBase64(sent.messageBytes),
  });
  expect('Bob decrypts Alice\'s message after reload', got?.plaintext, 'hallo 381g');
}

if (t.failed) { console.log('\n— clientConfig reload regression (381g) FAILED —'); process.exit(1); }
console.log('\n— clientConfig reload regression (381g) OK —');
process.exit(0);
