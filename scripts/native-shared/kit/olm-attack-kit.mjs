// The setting the Olm attack smokes share (3534f, Vision 1B.2A.3L §6 „Attack
// tests"): Bob (the page identity) and Alice (identity "alice") with real
// account-signed bundles from the key manager, learned by each other, and
// Mallory — an Olm account with no bundle anyone trusts, who holds every public
// key (bundles travel openly). The stand-ins come from olm-test-env.mjs.
//
// Import it FIRST: `const kit = await import("./olm-attack-kit.mjs");`

export const env = await import("./olm-test-env.mjs");
export const { ok, rejects, row, finish, makeAccount } = env;

const { initializeKeyManager } = await import("../../../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle } = await import("../../../src/app/lib/signal/peer-bundle-store.ts");
const { loadOlm } = await import("../../../src/app/lib/olm/index.ts");
export const S = await import("../../../src/app/lib/olm/sessions.ts");
export const olm = await loadOlm();

export const enc = (s) => new TextEncoder().encode(s);
export const dec = (b) => new TextDecoder().decode(b);

export const bobAcc = await makeAccount();
export const aliceAcc = await makeAccount();
export const BOB = bobAcc.deviceId;
export const ALICE = aliceAcc.deviceId;
export const bob = await initializeKeyManager(BOB, bobAcc.signingKey, null);
export const alice = await initializeKeyManager(ALICE, aliceAcc.signingKey, "alice");
await verifyAndStoreLearnedBundle(BOB, bobAcc.publicKeyJwk, bob.bundle);
await verifyAndStoreLearnedBundle(ALICE, aliceAcc.publicKeyJwk, alice.bundle);

/** Bob's rows for a peer — what an attack must not leave behind. */
export const bobRows = (peer) => ({
  sessions: row("aregoland-olm", "sessions", peer),
  trusted: row("aregoland-olm", "trusted", peer),
});

/** A first message from Mallory's own account to Bob's published keys. */
export function malloryFirst(text = "ich bin Alice") {
  const mallory = new olm.OlmAccount();
  return mallory.createOutboundSession(bob.bundle.olm.identityKey, bob.bundle.olm.fallbackKey).encrypt(enc(text));
}

/** Alice → Bob, Bob reads: the line stands (both directions once). */
export async function openLine() {
  const first = await S.olmEncrypt(BOB, enc("hallo"), "alice");
  await S.olmDecrypt(ALICE, first, null);
  const back = await S.olmEncrypt(ALICE, enc("zurück"), null);
  await S.olmDecrypt(BOB, back, "alice");
  return first;
}

/** A page Bob opens afresh — new memory, the same stored state. */
let pageNo = 0;
export async function freshPage() {
  pageNo++;
  return import(`../../../src/app/lib/olm/sessions.ts?attack-page=${pageNo}`);
}
