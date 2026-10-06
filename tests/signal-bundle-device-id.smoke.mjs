// 2958in — the own Signal bundle follows the device id it is published under.
//
// THE FINDING THIS RUN HOLDS DOWN. A device that joins an existing account
// („Vorhandenes Konto hinzufügen") first boots with an onboarding identity,
// and `initializeKeyManager` signs a live bundle for THAT id. Linking
// (`addThisDeviceToEudi`) then gives the device a NEW identity and reloads.
// The cached bundle was kept as long as the Signal identity key and the
// registration id matched — both survive the identity change — so the device
// kept handing out a bundle for its old id, signed by its old key. Every peer's
// `verifyPeerBundle` drops it (`bundle.deviceId !== expected`), no X3DH session
// comes up on the pair line, and `chatFailClosed` holds everything back in
// both directions: the second device's own chat messages stay „in Zustellung"
// and a granted history restore (`history_restore_chunk`) never goes out
// (checklist 4:P42, measured on dev: the new device's meta bundle carried the
// onboarding id, the contact had learned no bundle for the new id).
//
// WHAT IS MEASURED:
//   1. Same id twice: the cached bundle is reused unchanged (no needless
//      rotation on every start).
//   2. New id over the same Signal store: the bundle carries the NEW id, is
//      signed by the new key, and passes `verifyPeerBundle` for the new id.
//   3. Counter-check: the stale bundle from step 1 does NOT pass for the new id
//      (the wall the peer stood in front of).
//
// Runs as:  npx tsx tests/signal-bundle-device-id.smoke.mjs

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

// IndexedDB stand-in keyed by database + object store + key (the Signal store
// and the key-manager meta live in different databases).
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
};

const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyPeerBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

async function makeIdentity() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, signingKey: { privateKeyJwk } };
}

const onboarding = await makeIdentity();
const linked = await makeIdentity();
ok(onboarding.deviceId !== linked.deviceId, "setup: onboarding id and linked id differ");

// 1. First boot under the onboarding identity, then a restart under the same id.
const first = await initializeKeyManager(onboarding.deviceId, onboarding.signingKey);
ok(first.isNewIdentity && first.bundle?.deviceId === onboarding.deviceId, "1: first boot signs a bundle for the onboarding id");
const again = await initializeKeyManager(onboarding.deviceId, onboarding.signingKey);
ok(!again.isNewIdentity, "1: restart loads the same Signal store");
ok(again.bundle?.accountSig === first.bundle?.accountSig && again.bundle?.signedPreKeyId === first.bundle?.signedPreKeyId,
  "1: same id — the cached bundle is reused, no rotation");

// 2. Linking gave the device a new identity; the reload boots the key manager with it.
const after = await initializeKeyManager(linked.deviceId, linked.signingKey);
ok(!after.isNewIdentity, "2: the Signal store survives the identity change (same libsignal identity)");
ok(after.bundle?.deviceId === linked.deviceId, `2: the bundle carries the new device id (got ${after.bundle?.deviceId})`);
ok(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, after.bundle), "2: a peer accepts the bundle for the new id");
const restart = await initializeKeyManager(linked.deviceId, linked.signingKey);
ok(restart.bundle?.accountSig === after.bundle?.accountSig, "2: and keeps it across the next restart");

// 3. Counter-check: the stale bundle is exactly what a peer refuses.
ok(!(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, first.bundle)), "3: the stale onboarding bundle fails for the new id");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
