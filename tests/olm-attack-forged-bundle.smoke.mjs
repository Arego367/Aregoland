// 3534f attack test — FORGED BUNDLE (Native-Umbau.md §6). Bundles travel
// through many hands (handshake, share code, roster, join request, the
// server's join rows). Someone hands Bob a bundle for Alice's id that is not
// Alice's account's.
//
//   1. Bad `accountSig` (the v1 signature) → refused, nothing stored, Alice's
//      learned bundle stays.
//   2. Swapped Olm identity key (Mallory's key in Alice's bundle, signatures
//      left) → refused.
//   3. A whole bundle of Mallory's own account under Alice's id → refused
//      (the id is the hash of the account key; Mallory's key is another).
//   4. After all three, Mallory's first message under Alice's id still opens
//      nothing.
//
// Runs as:  npx tsx tests/olm-attack-forged-bundle.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-forged-bundle.smoke.mjs.patch (the v1 signature is not checked)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, olm, ALICE, alice, aliceAcc, makeAccount, malloryFirst, bobRows } = kit;
const { verifyAndStoreLearnedBundle, getLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");

const before = structuredClone(await getLearnedBundle(ALICE));
const forge = (f) => { const b = structuredClone(alice.bundle); f(b); return b; };

const badSig = forge((b) => { delete b.olm; b.accountSig = b.accountSig.slice(0, -4) + "AAAA"; });
ok((await verifyAndStoreLearnedBundle(ALICE, aliceAcc.publicKeyJwk, badSig)) === null, "1: a bundle with a bad accountSig is refused");
const mallory = new olm.OlmAccount();
const swapped = forge((b) => { b.olm.identityKey = mallory.curve25519Key(); });
ok((await verifyAndStoreLearnedBundle(ALICE, aliceAcc.publicKeyJwk, swapped)) === null, "2: a swapped Olm identity key is refused");
const mAcc = await makeAccount();
const mBundle = (await initializeKeyManager(mAcc.deviceId, mAcc.signingKey, "mallory")).bundle;
const asAlice = { ...structuredClone(mBundle), deviceId: ALICE };
ok((await verifyAndStoreLearnedBundle(ALICE, mAcc.publicKeyJwk, asAlice)) === null, "3: Mallory's own bundle under Alice's id is refused");
ok(JSON.stringify(await getLearnedBundle(ALICE)) === JSON.stringify(before), "1–3: Alice's learned bundle is untouched");

const m = malloryFirst();
ok(await rejects(S.olmDecrypt(ALICE, { type: m.messageType, body: m.body }, null), "OlmUntrustedError"), "4: Mallory's first message under Alice's id opens nothing");
ok(bobRows(ALICE).sessions === undefined, "4: no session stored");

finish();
