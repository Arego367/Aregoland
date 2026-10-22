// 3534f attack test — STALE FALLBACK KEY (Native-Umbau.md §6). A peer (or
// someone replaying an old capture) opens a session on a fallback key Bob
// rotated away two rotations ago.
//
//   1. It is refused as `OlmStaleKeyError` — the one error the live line
//      answers with a fresh introduction (p2p-manager `decryptOlm`), so an
//      honest sender recovers instead of being dropped in silence.
//   2. Nothing is stored for it (no session, no bound key), and Bob's account
//      is unchanged by the attempt.
//   3. One rotation back is still served (the previous key is kept).
//
// Runs as:  npx tsx tests/olm-attack-stale-key.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-stale-key.smoke.mjs.patch (stale keys not recognised)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, enc, dec, BOB, bob, bobRows, row, makeAccount } = kit;
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle, storeLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");

async function peer(name) {
  const acc = await makeAccount();
  const km = await initializeKeyManager(acc.deviceId, acc.signingKey, name);
  await verifyAndStoreLearnedBundle(acc.deviceId, acc.publicKeyJwk, km.bundle);
  return acc.deviceId;
}
const oldBundle = structuredClone(bob.bundle);
await S.rotateOlmFallbackKey(null);
const frank = await peer("frank");
await storeLearnedBundle(BOB, oldBundle);
const fromFrank = await S.olmEncrypt(BOB, enc("eine Rotation alt"), "frank");
ok(dec(await S.olmDecrypt(frank, fromFrank, null)) === "eine Rotation alt", "3: one rotation back is still served");

await S.rotateOlmFallbackKey(null);
const erin = await peer("erin");
const accountBefore = row("aregoland-olm", "account", "account").pickle;
const fromErin = await S.olmEncrypt(BOB, enc("zwei Rotationen alt"), "erin");
ok(await rejects(S.olmDecrypt(erin, fromErin, null), "OlmStaleKeyError"), "1: two rotations back: OlmStaleKeyError");
ok(bobRows(erin).sessions === undefined && bobRows(erin).trusted === undefined, "2: nothing stored for it");
ok(row("aregoland-olm", "account", "account").pickle === accountBefore, "2: Bob's account unchanged by the attempt");

finish();
