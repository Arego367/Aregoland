// 3534f attack test — REMOVED DEVICE STILL SENDING (Native-Umbau.md §6).
// Bob removes Alice as a contact (or forgets one of his own devices); her
// device keeps sending on the session it has.
//
//   1. Removing the contact (`removeContact`) drops Bob's Olm sessions with
//      that device and its bound key: a message on the old session is not
//      read any more.
//   2. An own device that is forgotten (`forgetAccountDevice`) loses its
//      sessions AND its learned bundle — it is no device of the account any
//      more, so even its first (pre-key) message, which never got an answer,
//      opens no new session.
//   (For a removed CONTACT a NEW first message is judged afresh by the device's signed bundle, and
//   what it says by the gates above — stranger gate, roster — as for any
//   device; that is not this layer's to refuse.)
//
// Runs as:  npx tsx tests/olm-attack-removed-device.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-removed-device.smoke.mjs.patch (contact removal keeps the sessions)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, enc, BOB, ALICE, bobRows, openLine, makeAccount } = kit;
const { removeContact } = await import("../src/app/auth/contacts.ts");
const { forgetAccountDevice } = await import("../src/app/lib/account-devices.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const settle = () => new Promise((r) => setTimeout(r, 50));

await openLine();
ok(bobRows(ALICE).sessions?.sessions.length >= 1 && !!bobRows(ALICE).trusted, "setup: Bob holds a session with Alice");
const pending = await S.olmEncrypt(BOB, enc("noch nach dem Entfernen"), "alice");
removeContact(ALICE);
await settle();
ok(bobRows(ALICE).sessions === undefined && bobRows(ALICE).trusted === undefined, "1: removing the contact drops session and bound key");
ok(await rejects(S.olmDecrypt(ALICE, pending, null), "OlmNoSessionError"), "1: her message on the old session is not read");

const ownAcc = await makeAccount();
const own = await initializeKeyManager(ownAcc.deviceId, ownAcc.signingKey, "zweitgeraet");
await verifyAndStoreLearnedBundle(ownAcc.deviceId, ownAcc.publicKeyJwk, own.bundle);
const first = await S.olmEncrypt(BOB, enc("hallo"), "zweitgeraet");
await S.olmDecrypt(ownAcc.deviceId, first, null);
const later = await S.olmEncrypt(BOB, enc("nach dem Vergessen"), "zweitgeraet");
forgetAccountDevice(ownAcc.deviceId);
await settle();
ok(bobRows(ownAcc.deviceId).sessions === undefined, "2: forgetting an own device drops its sessions");
ok(later.type === 0, "2: setup — its message is still a first (pre-key) message (no answer came)");
ok(await rejects(S.olmDecrypt(ownAcc.deviceId, later, null), "OlmUntrustedError"), "2: it opens no new session — its bundle is forgotten");
ok(bobRows(ownAcc.deviceId).sessions === undefined && bobRows(ownAcc.deviceId).trusted === undefined, "2: nothing stored for it");

finish();
