// 2943 (C4): the first-use grant rule — since 5306 the core's (card App part
// `olm`, `core/src/cards/app/olm_rules.rs`), asked through `olm/sessions.ts`
// (`allowOlmFirstUseFor`, `olmFirstUseAdmits`, `olmFirstUseMs`) on the real
// WebAssembly core.
//
// 3534g: the libsignal identity trust rule that this run held down until the
// Signal port went is gone; its Olm counterpart (`decideOlmTrust`) is held by
// tests/olm-sessions.smoke.mjs. The first-use grant stays — the live P2P path
// grants it for the Olm first message of a pair-room peer.
//
// Sichert ab:
//   • A first-use grant admits only the named peer's own address (`name` /
//     `name.1`), not another device number, not another peer, not another
//     identity, and it expires.
//   • A grant on `name.1` is the grant for `name`; an empty name grants nothing.
//   • The time it stands is short.
//
// Läuft als:  npx tsx tests/signal-identity-trust.smoke.mjs
// Mutant:     tests/mutants/tests/signal-identity-trust.smoke.mjs.patch (no grant admits)

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;
const { loadOlm } = await import("../src/app/lib/olm/index.ts");
await loadOlm();
const S = await import("../src/app/lib/olm/sessions.ts");

const TTL = S.olmFirstUseMs();
const now = 1_000_000;
S.allowOlmFirstUseFor("AC-PEER", null, now);
ok(S.olmFirstUseAdmits("AC-PEER", null, now) === true, "1a grant admits the bare name");
ok(S.olmFirstUseAdmits("AC-PEER.1", null, now) === true, "1b grant admits the device-1 address");
ok(S.olmFirstUseAdmits("AC-PEER.2", null, now) === false, "1c grant does not admit another device number");
ok(S.olmFirstUseAdmits("AC-OTHER.1", null, now) === false, "1d grant does not admit another peer");
ok(S.olmFirstUseAdmits("AC-NOBODY", null, now) === false, "1e no grant, no admission");
ok(S.olmFirstUseAdmits("AC-PEER.1", null, now + TTL - 1) === true
  && S.olmFirstUseAdmits("AC-PEER.1", null, now + TTL) === false, "1f grant expires after the TTL");
ok(TTL > 0 && TTL <= 120_000, "1g TTL is short (≤ 2 min)");
ok(S.olmFirstUseAdmits("AC-PEER", "other-identity", now) === false, "1h a grant holds for its own identity only");

S.allowOlmFirstUseFor("AC-DEV.1", "x", now);
ok(S.olmFirstUseAdmits("AC-DEV", "x", now) === true, "2a a grant on the device-1 address is the bare name's");
S.allowOlmFirstUseFor("", "y", now);
ok(S.olmFirstUseAdmits("", "y", now) === false, "2b an empty name grants nothing");
S.allowOlmFirstUseFor("AC-LATE", null, now + 2 * TTL);
ok(S.olmFirstUseAdmits("AC-LATE", null, now + 2 * TTL) === true
  && S.olmFirstUseAdmits("AC-PEER", null, now) === false, "2c a new grant drops the identity's run-out ones");

finish();
