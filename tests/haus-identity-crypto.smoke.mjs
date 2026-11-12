// 3301 (H2) — a Haus that knows this device under a profile runs its crypto as
// that profile: its own identity store, registration id, bundle, MLS key packages,
// session token and signatures — never the main identity's.
//
//   1. The store scope: a bound Haus → the profile's store; an unbound Haus and
//      an id that is not mine → the page's store, as before.
//   2. MLS: the registration id of a bound Haus is the profile's, not the main one's.
//   3. Bundle: the profile gets its own key manager; its bundle names its device
//      id, is signed by its key and verifies; the roster entry of the profile
//      carries exactly that bundle, the main entry the main bundle.
//   4. MLS key packages: the profile's pool is its own (the main pool untouched),
//      a spent package leaves the profile's pool.
//   5. A Haus line's session token for the profile goes to the profile's slot;
//      the page's token stays.
//   6. The sender-key share proof is signed by the profile's key.
//   7. A Haus sync envelope sealed to the profile opens on the profile's store
//      and NOT on the main one (two identities, two stores, no crossing).
//   8. Deleting the profile's keys takes its pool, bundle and token along.
//
// Runs as:  npx tsx tests/haus-identity-crypto.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

// IndexedDB stand-in keyed by database + object store + key (no third-party
// fake: needs Aras' approval) — the shape signal-identity-per-profile uses.
const idbRows = new Map();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const makeStore = (storeName) => ({
        put: (value, key) => { idbRows.set(idbKey(dbName, storeName, key), value); return {}; },
        get: (key) => {
          const r = {};
          queueMicrotask(() => { r.result = idbRows.get(idbKey(dbName, storeName, key)); r.onsuccess?.(); });
          return r;
        },
        delete: (key) => { idbRows.delete(idbKey(dbName, storeName, key)); return {}; },
      });
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: (storeName) => makeStore(storeName),
        transaction: (storeName) => {
          const tx = { objectStore: () => makeStore(storeName) };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
  deleteDatabase: () => { const req = {}; queueMicrotask(() => req.onsuccess?.()); return req; },
  databases: async () => [],
};
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, verifyData } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const { getIdentitySessionToken } = await import("../src/app/lib/identities/inbox-identities.ts");
const { prepareIdentitySignal } = await import("../src/app/lib/identities/identity-signal.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { initializeSignal } = await import("../src/app/lib/signal/index.ts");
const { verifyPeerBundle, verifyAndStoreLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { saveLocalSignalBundle, loadLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { getMlsRegistrationId } = await import("../src/app/lib/mls/index.ts");
const kp = await import("../src/app/lib/mls/key-package.ts");
const { memberBundleField } = await import("../src/app/lib/spaces-domain.ts");
const { getSessionToken } = await import("../src/app/auth/session-token.ts");
const { buildSenderKeyShareProof } = await import("../src/app/lib/sender-key-distribution.ts");
const { encryptSpaceSync, decryptSpaceSync } = await import("../src/app/lib/space-sync-crypto.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

// Setup: main identity K; two further identities P (bound to Haus space-P) and
// Q (bound to space-Q) on this device — Q plays the other member in 7.
const K = await makeKeys();
localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk,
  createdAt: "2026-10-15T00:00:00Z", keyType: "jwk",
}));
(await import("../src/app/auth/session-token.ts")).setSessionToken("token-main");
const further = {};
for (const [id, space] of [["profile-P", "space-P"], ["profile-Q", "space-Q"]]) {
  const k = await makeKeys();
  further[id] = k;
  keysStore.writeIdentityKeys({
    identityId: id, deviceId: k.deviceId, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk,
    eudiHash: "hash-3301", profileRoot: k.deviceId, accountSecret: null,
  });
  registry.putIdentity({ id, deviceIds: [k.deviceId], alId: null, nickname: id, avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
  registry.bindIdentity(id, "haus", space);
}
const P = further["profile-P"];
const Q = further["profile-Q"];

// 1.
ok(haus.hausSignalScope("space-P") === "profile-P", "1: a Haus bound to P runs on P's store");
ok(haus.hausSignalScope("space-M") === null, "1: an unbound Haus runs on the page's (main) store");
ok(haus.signalScopeOfDevice(P.deviceId) === "profile-P" && haus.signalScopeOfDevice(K.deviceId) === null,
  "1: an own device id names its identity's store");
ok(haus.signalScopeOfDevice("AC-NOT-MINE") === undefined && haus.signalStoreScope("AC-NOT-MINE") === null,
  "1: an id that is not mine names no store and falls back to the page's");

// 2.
const mainSignal = await initializeSignal(null);
const pSignal = await initializeSignal("profile-P");
ok(await getMlsRegistrationId("space-P") === pSignal.registrationId, "2: MLS in P's Haus uses P's registration id");
ok(await getMlsRegistrationId("space-M") === mainSignal.registrationId, "2: MLS in an unbound Haus uses the main registration id");
ok(pSignal.registrationId !== mainSignal.registrationId || pSignal.identityKeyPair !== mainSignal.identityKeyPair,
  "2: P's store is not the main store");

// 3.
const main = await initializeKeyManager(K.deviceId, { keyType: "jwk", privateKeyJwk: K.privateKeyJwk }, null);
saveLocalSignalBundle(main.bundle);
ok(await prepareIdentitySignal("profile-P"), "3: P's key manager runs and signs a bundle");
await prepareIdentitySignal("profile-Q");
const pBundle = loadLocalSignalBundle(P.deviceId);
ok(pBundle?.deviceId === P.deviceId, "3: P's bundle names P's device id");
ok(pBundle && await verifyPeerBundle(P.deviceId, P.publicKeyJwk, pBundle), "3: P's bundle verifies against P's key");
ok(pBundle && pBundle.olm.identityKey !== main.bundle.olm.identityKey && pBundle.registrationId !== main.bundle.registrationId, "3: P's bundle carries neither the main Olm key nor the main registration id");
ok(loadLocalSignalBundle(K.deviceId)?.deviceId === K.deviceId && loadLocalSignalBundle()?.deviceId === K.deviceId,
  "3: the page's bundle stays the main one");
ok(loadLocalSignalBundle("AC-NOT-MINE") === null, "3: no bundle for an id that is not mine");
ok(memberBundleField({ deviceId: P.deviceId }).signalBundle?.bundle?.deviceId === P.deviceId,
  "3: P's roster entry carries P's bundle");
ok(memberBundleField({ deviceId: K.deviceId }).signalBundle?.bundle?.deviceId === K.deviceId,
  "3: the main roster entry carries the main bundle");

// 4.
const pPool = kp.getHandshakeKeyPackages(P.deviceId);
ok(pPool.length === kp.HANDSHAKE_POOL_TARGET, "4: P has a full key-package pool of its own");
ok(kp.getHandshakeKeyPackages().length === 0 && localStorage.getItem("aregoland_mls_handshake_pool") === null,
  "4: the main pool is untouched by P's");
ok(!kp.getHandshakeKeyPackages(Q.deviceId).some((x) => pPool.includes(x)), "4: Q's pool shares nothing with P's");
ok(kp.takePrivatePackage(pPool[0]) !== null && !kp.getHandshakeKeyPackages(P.deviceId).includes(pPool[0]),
  "4: a spent package leaves P's pool");

// 5.
haus.keepSessionTokenOf(P.deviceId, "token-P");
ok(getIdentitySessionToken("profile-P") === "token-P", "5: a Haus line's token for P lands in P's slot");
ok(getSessionToken() === "token-main", "5: the page's token is not overwritten");
ok(haus.hausSessionToken("space-P") === "token-P" && haus.hausSessionToken("space-M") === "token-main",
  "5: Haus routes read the token of the identity the Haus knows");

// 6.
const proof = await buildSenderKeyShareProof("space-P", P.deviceId, "AC-TARGET");
ok(proof.sender_public_key_jwk?.x === P.publicKeyJwk.x, "6: the share proof carries P's key");
ok(await verifyData(P.publicKeyJwk, proof.signature, `space-sender-key-share|space-P|${P.deviceId}|AC-TARGET|${proof.timestamp}`),
  "6: and P's signature over the canonical string");
ok(Object.keys(await buildSenderKeyShareProof("space-P", "AC-NOT-MINE", "AC-TARGET")).length === 0,
  "6: no proof for a sender id that is not mine");

// 7. Q sends a sync envelope to P; both stand on this device, each on its own store.
ok(!!await verifyAndStoreLearnedBundle(P.deviceId, P.publicKeyJwk, pBundle), "7: setup: P's bundle learned");
ok(!!await verifyAndStoreLearnedBundle(Q.deviceId, Q.publicKeyJwk, loadLocalSignalBundle(Q.deviceId)), "7: setup: Q's bundle learned");
const payload = { space_id: "space-P", note: "Hausstand" };
const env = await encryptSpaceSync(Q.deviceId, P.deviceId, payload);
ok(env?.sender_device_id === Q.deviceId, "7: Q seals on Q's store");
const onMain = await decryptSpaceSync(env, K.deviceId);
ok(onMain === null, "7: the main store cannot open what was sealed to P");
const onP = await decryptSpaceSync(env, P.deviceId);
ok(onP?.note === "Hausstand", "7: P's store opens it");

// 8.
keysStore.dropIdentityKeys("profile-P");
ok(loadLocalSignalBundle(P.deviceId) === null && getIdentitySessionToken("profile-P") === null
  && ![...ls.keys()].some((k) => k.endsWith("profile-P") && k.startsWith("aregoland_identity_")),
  "8: P's pool, bundle and token go with its keys");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
