// 3534e — the inbox 1:1 envelopes (house sync, sender-key share) choose Olm
// where the target can, through ONE chooser (`src/app/lib/olm/one-to-one.ts`).
//
// Two identities in one page, as on a phone with a separated profile (each its
// own store scope, `signalStoreScope`): Bob is the page, Alice the profile.
// Carol (another profile) publishes no Olm part — an older device in effect.
//
// What it holds down:
//   1. House sync Bob → Alice and back: the envelope carries `olm_message`
//      and no `signal_message`; it opens to the same payload.
//   2. Towards Carol (no Olm part): `signal_message` exactly as before, it
//      opens, and the Signal send and read are counted for 3534g.
//   3. A forged Olm first message under Alice's id (Mallory, holding Bob's
//      bundle) does not open — `decryptSpaceSync` gives null.
//   4. The sender-key share: Bob's share to Alice goes as `olm_message`;
//      Alice's device stores the key from it.
//
// Runs as:  npx tsx tests/olm-one-to-one.smoke.mjs
// Mutant:   tests/mutants/tests/olm-one-to-one.smoke.mjs.patch (the chooser never takes Olm)

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const posted = [];
globalThis.fetch = async (url, init) => {
  posted.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
  return { ok: true, status: 200, json: async () => ({}) };
};

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const profiles = await import("../src/app/lib/profiles.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { storeLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { encryptSpaceSync, decryptSpaceSync } = await import("../src/app/lib/space-sync-crypto.ts");
const { distributeOwnSenderKey, handleIncomingSenderKeyShare } = await import("../src/app/lib/sender-key-distribution.ts");
const { flushLegacySignalSummary } = await import("../src/app/lib/olm/legacy-signal-count.ts");
const { loadOlm } = await import("../src/app/lib/olm/index.ts");

// Bob: the page identity.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const bob = {
  deviceId: await deriveDeviceIdFromJwk(publicKeyJwk),
  displayName: "Bob", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk",
};
localStorage.setItem("aregoland_identity", JSON.stringify(bob));
profiles.ensureProfilesInitialized(bob.deviceId);
const bobKm = await initializeKeyManager(bob.deviceId, { privateKeyJwk }, null);

async function profile(name) {
  const p = await profiles.createSeparatedProfile(name, "hash", bob);
  const k = keysStore.readIdentityKeys(p.id);
  const km = await initializeKeyManager(p.deviceId, { privateKeyJwk: k.privateKeyJwk }, p.id);
  return { id: p.id, deviceId: p.deviceId, km };
}
const alice = await profile("Alice");
const carol = await profile("Carol");
ok(!!bobKm.bundle.olm && !!alice.km.bundle.olm, "setup: Bob and Alice publish Olm keys");

await storeLearnedBundle(bob.deviceId, bobKm.bundle);
await storeLearnedBundle(alice.deviceId, alice.km.bundle);
const carolOld = structuredClone(carol.km.bundle);
delete carolOld.olm; // what an older device publishes
await storeLearnedBundle(carol.deviceId, carolOld);
flushLegacySignalSummary();

// ── 1 ──
const payload = { space_id: "haus-1", n: 1 };
const toAlice = await encryptSpaceSync(bob.deviceId, alice.deviceId, payload);
ok(!!toAlice?.olm_message && toAlice.signal_message === undefined, "1: Bob → Alice: olm_message, no signal_message");
const atAlice = await decryptSpaceSync(toAlice, alice.deviceId);
ok(atAlice?.space_id === "haus-1" && atAlice.n === 1, "1: Alice opens it");
const toBob = await encryptSpaceSync(alice.deviceId, bob.deviceId, { space_id: "haus-1", n: 2 });
ok(!!toBob?.olm_message, "1: Alice → Bob on Olm too");
ok((await decryptSpaceSync(toBob, bob.deviceId))?.n === 2, "1: Bob opens it");
ok(flushLegacySignalSummary() === null, "1: no legacy Signal envelope counted");

// ── 2 ──
const toCarol = await encryptSpaceSync(bob.deviceId, carol.deviceId, { space_id: "haus-1", n: 3 });
ok(!!toCarol?.signal_message && toCarol.olm_message === undefined, "2: towards an older device: signal_message as before");
ok((await decryptSpaceSync(toCarol, carol.deviceId))?.n === 3, "2: it opens");
const counted = flushLegacySignalSummary() ?? "";
ok(/space-sync sent=1 received=1/.test(counted), `2: the Signal send and read are counted (${counted})`);

// ── 3 ──
const olm = await loadOlm();
const mallory = new olm.OlmAccount();
const forged = mallory.createOutboundSession(bobKm.bundle.olm.identityKey, bobKm.bundle.olm.fallbackKey)
  .encrypt(new TextEncoder().encode(JSON.stringify({ space_id: "haus-1", n: 99 })));
const forgedEnv = {
  v: 1, sender_device_id: alice.deviceId,
  olm_message: { type: forged.messageType, body: Buffer.from(forged.body).toString("base64") },
};
ok((await decryptSpaceSync(forgedEnv, bob.deviceId)) === null, "3: a forged Olm first message under Alice's id does not open");

// ── 4 ──
posted.length = 0;
const shared = await distributeOwnSenderKey({ myDeviceId: bob.deviceId, spaceId: "haus-1", channelId: "kanal-1", memberIds: [alice.deviceId] });
const share = posted.find((p) => p.url.endsWith("/space-sender-key-share"))?.body?.payload;
ok(shared.delivered.includes(alice.deviceId) && !!share?.olm_message && share.signal_message === undefined,
  "4: the sender-key share goes as olm_message");
ok(await handleIncomingSenderKeyShare(share, alice.deviceId), "4: Alice's device opens it and stores the key");

finish();
