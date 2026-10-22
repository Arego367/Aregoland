// 3534f attack test — A FIRST MESSAGE WITH ANOTHER IDENTITY THAN THE LEARNED
// ONE (Native-Umbau.md §6). Mallory holds Bob's public bundle (bundles travel
// openly) and opens a session to him, claiming to be someone.
//
//   1. Under Alice's id (her bundle is learned): refused, nothing stored.
//   2. Under an id Bob knows nothing of (no bundle, no bound key): refused —
//      there is no blind first use.
//   3. A live first-use grant names ONE peer and is spent once: a grant for
//      Dave does not admit Carol.
//
// Runs as:  npx tsx tests/olm-attack-foreign-prekey.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-foreign-prekey.smoke.mjs.patch (every first use is admitted)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, ALICE, bobRows, malloryFirst } = kit;

const a = malloryFirst();
ok(await rejects(S.olmDecrypt(ALICE, { type: 0, body: a.body }, null), "OlmUntrustedError"), "1: under Alice's id: refused");
ok(bobRows(ALICE).sessions === undefined && bobRows(ALICE).trusted === undefined, "1: nothing stored");
const NOBODY = "AC-NIEMAND-000000000000";
const b = malloryFirst();
ok(await rejects(S.olmDecrypt(NOBODY, { type: 0, body: b.body }, null), "OlmUntrustedError"), "2: under an unknown id: refused");
ok(bobRows(NOBODY).sessions === undefined, "2: nothing stored");
S.allowOlmFirstUseFor("AC-DAVE-0000000000000", null);
const c = malloryFirst();
ok(await rejects(S.olmDecrypt("AC-CAROL-000000000000", { type: 0, body: c.body }, null), "OlmUntrustedError"), "3: a grant for Dave does not admit Carol");

finish();
