// 3277 — every profile on a phone has its own Signal identity.
//
// THE FINDING THIS RUN HOLDS DOWN. `switchProfile` / `createSeparatedProfile`
// swap localStorage only. The Signal store in IndexedDB (`aregoland-signal`)
// was one per device, so a separated profile loaded the main profile's
// identity key pair and registration id and signed them into ITS bundle —
// measured before the fix: profile B published byte for byte A's
// `signalIdentityKey` and the same `registrationId`. Anyone talking to both
// profiles could link them; their sessions shared one store.
//
// WHAT IS MEASURED:
//   1. A separated profile publishes a different identity key than the main one.
//   2. The main profile keeps the database it always had (existing phones keep
//      their key); the separated one has its own `aregoland-signal.<id>`.
//   3. Switching back and forth, IN ONE PAGE (no reload), hands each profile
//      its own key again — no reuse after a switch; MLS's registration id too.
//   4. Sessions do not cross: a session stored under B is not in A's store.
//   5. The native mirror knows the profile's store (dump + restore list).
//   6. Deleting B drops its Signal databases; the sweep drops a store whose
//      profile is gone and keeps every profile that still lies here.
//   7. 3284: deleting a NON-separated profile while a separated one is active
//      leaves the main identity's store alone — it is shared, not its own.
//
// Runs as:  npx tsx tests/signal-identity-per-profile.smoke.mjs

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

// IndexedDB stand-in keyed by database + object store + key, with
// deleteDatabase and databases() (no third-party fake: needs Aras' approval).
const idbRows = new Map();
const dbNames = new Set();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      dbNames.add(dbName);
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
  deleteDatabase: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      dbNames.delete(dbName);
      for (const k of [...idbRows.keys()]) if (k.startsWith(dbName + SEP)) idbRows.delete(k);
      req.onsuccess?.();
    });
    return req;
  },
  databases: async () => [...dbNames].map((name) => ({ name, version: 1 })),
};
// `/identity/separate` and `/identity/unlink` answer ok.
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { initializeSignal } = await import("../src/app/lib/signal/index.ts");
const { activeSignalIdentityId, signalDbName } = await import("../src/app/lib/signal/identity-scope.ts");
const { sweepLeftSignalIdentities } = await import("../src/app/lib/signal/identity-sweep.ts");
const { mirrorSpecFor, mirroredDbSpecs } = await import("../src/app/lib/native/idb-mirror.ts");
const { getMlsRegistrationId } = await import("../src/app/lib/mls/index.ts");
const profiles = await import("../src/app/lib/profiles.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { verifyPeerBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const settle = () => new Promise((r) => setTimeout(r, 20));

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const main = {
  deviceId: await deriveDeviceIdFromJwk(publicKeyJwk),
  displayName: "A", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-14T00:00:00Z", keyType: "jwk",
};
localStorage.setItem("aregoland_identity", JSON.stringify(main));
profiles.ensureProfilesInitialized(main.deviceId);
ok(activeSignalIdentityId() === null, "setup: the main profile runs under the main identity");

const a = await initializeKeyManager(main.deviceId, { privateKeyJwk });
const b = await profiles.createSeparatedProfile("B", "hash", main);
const bIdentity = JSON.parse(localStorage.getItem("aregoland_identity"));
ok(activeSignalIdentityId() === b.id, "setup: the separated profile runs under its own identity id");
const bb = await initializeKeyManager(b.deviceId, { privateKeyJwk: bIdentity.privateKeyJwk });

// 1.
ok(bb.isNewIdentity, "1: the separated profile generates a fresh Signal identity");
ok(a.bundle.signalIdentityKey !== bb.bundle.signalIdentityKey, "1: B's bundle does not carry A's identity key");
ok(await verifyPeerBundle(b.deviceId, bIdentity.publicKeyJwk, bb.bundle), "1: B's bundle is valid for B's id");

// 2.
ok(dbNames.has("aregoland-signal") && dbNames.has("aregoland-signal-meta"), "2: the main profile keeps aregoland-signal / -meta");
ok(dbNames.has(signalDbName("aregoland-signal", b.id)) && dbNames.has(signalDbName("aregoland-signal-meta", b.id)),
  "2: B has its own aregoland-signal.<id> / -meta.<id>");

// 3. No reload between switches: the per-identity memo must not hand one profile the other's key.
const regB = await getMlsRegistrationId("space-3277");
ok(regB === bb.registrationId, "3: MLS reads B's registration id while B is active");
profiles.switchProfile(main.deviceId);
const a2 = await initializeKeyManager(main.deviceId, { privateKeyJwk });
ok(a2.bundle.signalIdentityKey === a.bundle.signalIdentityKey && !a2.isNewIdentity, "3: back on A — A's own key, not a new one");
ok(await getMlsRegistrationId("space-3277") === a.registrationId, "3: MLS reads A's registration id after the switch");
profiles.switchProfile(b.id);
const b2 = await initializeKeyManager(b.deviceId, { privateKeyJwk: bIdentity.privateKeyJwk });
ok(b2.bundle.signalIdentityKey === bb.bundle.signalIdentityKey && !b2.isNewIdentity, "3: back on B — B's own key again");
ok(b2.bundle.accountSig === bb.bundle.accountSig, "3: B's cached bundle is reused, no needless rotation");

// 4.
const sB = (await initializeSignal(b.id)).store;
const sA = (await initializeSignal(null)).store;
await sB.storeSession("peer.1", "record-of-B");
ok(await sB.loadSession("peer.1") === "record-of-B", "4: B's session lies in B's store");
ok(await sA.loadSession("peer.1") === undefined, "4: A's store does not see B's session");

// 5.
const specB = mirrorSpecFor(signalDbName("aregoland-signal", b.id));
ok(specB?.primaryStore === "identity" && specB.stores.length === 5, "5: the mirror has a spec for B's store (Signal schema)");
ok(mirroredDbSpecs().some((s) => s.db === signalDbName("aregoland-signal", b.id)), "5: while B is active, its store is in the dump/restore list");
ok(mirrorSpecFor("aregoland-signal-meta.x") === undefined && mirrorSpecFor("aregoland-signal.") === undefined,
  "5: only the store family is mirrored, nothing else");

// 6. Delete B from A; then a left-over store of a gone profile is swept.
profiles.switchProfile(main.deviceId);
await profiles.deleteProfile(b.id, "hash", main);
await settle();
ok(!dbNames.has(signalDbName("aregoland-signal", b.id)) && !dbNames.has(signalDbName("aregoland-signal-meta", b.id)),
  "6: deleting B drops its Signal store and meta");
ok(dbNames.has("aregoland-signal"), "6: A's store stays");
await (await initializeSignal("gone")).store.storeSession("x.1", "r");
await (await initializeSignal("kept")).store.storeSession("x.1", "r");
localStorage.setItem("__p_kept__aregoland_identity", "{}");
const swept = await sweepLeftSignalIdentities([main.deviceId]);
ok(swept.includes("gone") && !dbNames.has(signalDbName("aregoland-signal", "gone")), "6: the sweep drops the store of a gone profile");
ok(dbNames.has(signalDbName("aregoland-signal", "kept")), "6: the sweep keeps a store whose profile still has a snapshot here");
ok(dbNames.has("aregoland-signal") && dbNames.has("aregoland-signal-meta"), "6: the main store is never swept");

// 7. Active is a separated C; the main profile A (non-separated) is deleted.
const c = await profiles.createSeparatedProfile("C", "hash", main);
ok(activeSignalIdentityId() === c.id, "7: setup: the separated C is active");
const cIdentity = JSON.parse(localStorage.getItem("aregoland_identity"));
await profiles.deleteProfile(main.deviceId, "hash", cIdentity);
await settle();
ok(!profiles.listProfiles().some((p) => p.id === main.deviceId), "7: setup: A is deleted");
ok(dbNames.has("aregoland-signal") && dbNames.has("aregoland-signal-meta"),
  "7: deleting a non-separated profile keeps the main identity's store and meta");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
