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
//   3. Both identities at once, IN ONE PAGE (3301 one view): each keeps its
//      own key — no reuse; MLS's registration id per Haus too.
//   4. The registration ids do not cross: each store holds its own (3534g: no sessions here).
//   5. The native mirror knows the profile's store (dump + restore list).
//   6. Deleting B drops its Signal databases; the sweep drops a store whose
//      profile is gone and keeps every profile that still lies here.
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

// 3642 (card 2 part 2): the identity is read from the core's start module,
// which node loads on the first such read — from then on the Olm part loads
// too, and a bundle made before without it is made again (3534d). So the
// module is there from the start, and every bundle here carries the Olm part.
const { useOlmBytesForTests } = await import("../src/app/lib/olm/index.ts");
const { readFileSync: readWasm } = await import("node:fs");
useOlmBytesForTests(readWasm(new URL("../src/app/lib/core/wasm/aregoland_core_bg.wasm", import.meta.url)));
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { initializeSignal } = await import("../src/app/lib/signal/index.ts");
const { activeSignalIdentityId, signalDbName } = await import("../src/app/lib/signal/identity-scope.ts");
const { sweepLeftSignalIdentities } = await import("../src/app/lib/signal/identity-sweep.ts");
const { mirrorSpecFor, mirroredDbSpecs } = await import("../src/app/lib/native/idb-mirror.ts");
const { getMlsRegistrationId } = await import("../src/app/lib/mls/index.ts");
const profiles = await import("../src/app/lib/profiles.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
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
// 3301 (H5f): B is made IN PLACE — the page stays A, B runs beside it on its
// own store (its identity id as the scope), no switch.
const b = await profiles.createSeparatedProfile("B", "hash", main);
const bKeys = keysStore.readIdentityKeys(b.id);
ok(activeSignalIdentityId() === null && !!bKeys, "setup: the page stays A, B's keys lie in the identity store");
const bb = await initializeKeyManager(b.deviceId, { privateKeyJwk: bKeys.privateKeyJwk }, b.id);

// 1.
ok(bb.isNewIdentity, "1: the separated profile generates a fresh Signal identity");
ok(a.bundle.olm.identityKey !== bb.bundle.olm.identityKey && a.registrationId !== bb.registrationId, "1: B's bundle carries neither A's Olm key nor A's registration id");
ok(await verifyPeerBundle(b.deviceId, bKeys.publicKeyJwk, bb.bundle), "1: B's bundle is valid for B's id");

// 2.
ok(dbNames.has("aregoland-signal") && dbNames.has("aregoland-signal-meta"), "2: the main profile keeps aregoland-signal / -meta");
ok(dbNames.has(signalDbName("aregoland-signal", b.id)) && dbNames.has(signalDbName("aregoland-signal-meta", b.id)),
  "2: B has its own aregoland-signal.<id> / -meta.<id>");

// 3. Both at once, in one page: each identity keeps its own key and id.
registry.bindIdentity(b.id, "haus", "space-3277");
ok(await getMlsRegistrationId("space-3277") === bb.registrationId, "3: MLS reads B's registration id in B's Haus");
ok(await getMlsRegistrationId("space-main") === a.registrationId, "3: and A's in A's, at the same time");
const a2 = await initializeKeyManager(main.deviceId, { privateKeyJwk });
ok(a2.bundle.olm.identityKey === a.bundle.olm.identityKey && a2.registrationId === a.registrationId && !a2.isNewIdentity, "3: A keeps its own key and id, not new ones");
const b2 = await initializeKeyManager(b.deviceId, { privateKeyJwk: bKeys.privateKeyJwk }, b.id);
ok(b2.bundle.olm.identityKey === bb.bundle.olm.identityKey && b2.registrationId === bb.registrationId && !b2.isNewIdentity, "3: B keeps its own key and id");
ok(b2.bundle.accountSig === bb.bundle.accountSig, "3: B's cached bundle is reused, no needless rotation");

// 4.
// 3534g: no sessions lie in the identity store any more (Olm keeps them,
// per identity too — tests/olm-identity-per-profile.smoke.mjs); what stays
// apart is the registration id each store holds.
const sB = (await initializeSignal(b.id)).store;
const sA = (await initializeSignal(null)).store;
ok(await sB.getLocalRegistrationId() === bb.registrationId && await sA.getLocalRegistrationId() === a.registrationId,
  "4: each store holds its own identity's registration id");

// 5.
const specB = mirrorSpecFor(signalDbName("aregoland-signal", b.id));
ok(specB?.primaryStore === "identity" && specB.stores.length === 1 && specB.version === 2, "5: the mirror has a spec for B's store (identity schema, version 2)");
ok(mirroredDbSpecs().some((s) => s.db === signalDbName("aregoland-signal", b.id)), "5: B's store is in the dump/restore list all the time (one view)");
ok(mirrorSpecFor("aregoland-signal-meta.x") === undefined && mirrorSpecFor("aregoland-signal.") === undefined,
  "5: only the store family is mirrored, nothing else");

// 6. Delete B; then a left-over store of a gone profile is swept.
await profiles.deleteProfile(b.id, "hash", main);
await settle();
ok(!dbNames.has(signalDbName("aregoland-signal", b.id)) && !dbNames.has(signalDbName("aregoland-signal-meta", b.id)),
  "6: deleting B drops its Signal store and meta");
ok(dbNames.has("aregoland-signal"), "6: A's store stays");
ok(!mirroredDbSpecs().some((s) => s.db === signalDbName("aregoland-signal", b.id)), "6: and it leaves the mirror list");
await initializeSignal("gone");
await initializeSignal("kept");
localStorage.setItem("__p_kept__aregoland_identity", "{}");
const swept = await sweepLeftSignalIdentities([main.deviceId]);
ok(swept.includes("gone") && !dbNames.has(signalDbName("aregoland-signal", "gone")), "6: the sweep drops the store of a gone profile");
ok(dbNames.has(signalDbName("aregoland-signal", "kept")), "6: the sweep keeps a store whose profile still has a snapshot here");
ok(dbNames.has("aregoland-signal") && dbNames.has("aregoland-signal-meta"), "6: the main store is never swept");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
