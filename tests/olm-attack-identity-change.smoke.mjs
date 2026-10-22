// 3534f attack test — IDENTITY CHANGE OF A KNOWN CONTACT (Native-Umbau.md §6).
//
//   1. Without a new bundle, a first message under Alice's id with ANOTHER
//      identity key (an impostor, or Alice's wiped device before its bundle
//      travelled) is refused — the bound key and the learned bundle decide.
//   2. With Alice's account-signed new bundle (she re-keyed), the new key is
//      accepted, bound, and her OLD sessions are dropped: a message on the
//      dead identity's session is not read any more.
//
// Runs as:  npx tsx tests/olm-attack-identity-change.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-identity-change.smoke.mjs.patch (a re-anchor keeps the old sessions)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, enc, dec, BOB, ALICE, aliceAcc, bobRows, openLine, malloryFirst, row } = kit;
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");

await openLine();
const bound = row("aregoland-olm", "trusted", ALICE);
const m = malloryFirst("neues Gerät, glaub mir");
ok(await rejects(S.olmDecrypt(ALICE, { type: 0, body: m.body }, null), "OlmUntrustedError"), "1: another identity key under Alice's id is refused");
ok(row("aregoland-olm", "trusted", ALICE) === bound, "1: the bound key stays");

const rekeyed = await initializeKeyManager(ALICE, aliceAcc.signingKey, "alice-neu");
ok(!!(await verifyAndStoreLearnedBundle(ALICE, aliceAcc.publicKeyJwk, rekeyed.bundle)), "2: Alice's re-keyed bundle is account-signed and learned");
const deadSessionMsg = await S.olmEncrypt(BOB, enc("vom alten Schlüssel"), "alice");
const fromNew = await S.olmEncrypt(BOB, enc("neuer Schlüssel"), "alice-neu");
ok(dec(await S.olmDecrypt(ALICE, fromNew, null)) === "neuer Schlüssel", "2: the new key is accepted");
ok(row("aregoland-olm", "trusted", ALICE) === rekeyed.bundle.olm.identityKey, "2: and bound");
ok(await rejects(S.olmDecrypt(ALICE, deadSessionMsg, null)), "2: a message on the dead identity's session is not read");
ok(bobRows(ALICE).sessions?.sessions.length === 1, "2: only the new session is left");

finish();
