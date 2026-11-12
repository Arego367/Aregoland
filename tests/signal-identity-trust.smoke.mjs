// 2943 (C4): the first-use grant rule (`src/app/lib/signal/first-use.ts`).
//
// 3534g: the libsignal identity trust rule that this run held down until the
// Signal port went is gone; its Olm counterpart (`decideOlmTrust`) is held by
// tests/olm-sessions.smoke.mjs. The first-use grant stays — the live P2P path
// grants it for the Olm first message of a pair-room peer (`allowOlmFirstUseFor`).
//
// Sichert ab:
//   • A first-use grant admits only the named peer's own address (`name` /
//     `name.1`), not another device number, not another peer, and it expires.
//   • The time it stands is short.
//
// Läuft als:  npx tsx tests/signal-identity-trust.smoke.mjs

const { firstUseAdmits, pruneFirstUse, addressNameOf, FIRST_USE_TTL_MS } =
  await import("../src/app/lib/signal/first-use.ts");

let failed = 0;
function check(name, ok, why = "") {
  if (ok) console.log(`  ok  ${name}`);
  else { failed++; console.error(`  FAIL ${name}${why ? ` — ${why}` : ""}`); }
}

const now = 1_000_000;
const grants = new Map([["AC-PEER", now + FIRST_USE_TTL_MS]]);
check("1a grant admits the bare name", firstUseAdmits(grants, "AC-PEER", now) === true);
check("1b grant admits the device-1 address", firstUseAdmits(grants, "AC-PEER.1", now) === true);
check("1c grant does not admit another device number", firstUseAdmits(grants, "AC-PEER.2", now) === false);
check("1d grant does not admit another peer", firstUseAdmits(grants, "AC-OTHER.1", now) === false);
check("1e no grant, no admission", firstUseAdmits(new Map(), "AC-PEER", now) === false);
check("1f grant expires after the TTL",
  firstUseAdmits(grants, "AC-PEER.1", now + FIRST_USE_TTL_MS) === false && !grants.has("AC-PEER"));
check("1g TTL is short (≤ 2 min)", FIRST_USE_TTL_MS > 0 && FIRST_USE_TTL_MS <= 120_000);

const old = new Map([["a", now - 1], ["b", now + 5]]);
pruneFirstUse(old, now);
check("2a prune drops the expired grant and keeps the live one", !old.has("a") && old.has("b"));
check("2b address name: device suffix cut, bare name kept",
  addressNameOf("AC-PEER.1") === "AC-PEER" && addressNameOf("AC-PEER") === "AC-PEER");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nsignal-identity-trust: all checks passed");
