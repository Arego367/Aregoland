// 3301 (F1) — the identity registry, its bindings and the one resolver.
//
// WHAT IS MEASURED:
//   1. A new separated profile stands in the registry as an identity of its own
//      (its device id, outward name, hidden flag); a profile under the main
//      identity never does — the main identity is `null`, no record.
//   2. A separated profile that existed before the registry (only in the
//      profile list) is read in at start; its AL-ID and picture follow.
//   3. `identityFor`: no place → the page's own identity; a bound place → the
//      bound identity, on any page; a binding to an identity that is gone
//      decides nothing; the Signal / MLS start reads its default through it.
//   4. The namespace move (since 3301 H5e only the start's way back into the
//      one view) leaves the registry and the bindings where they are.
//   5. Hidden mode reaches the record.
//   6. Deleting the profile drops its record and every binding to it; the
//      sweep keeps the store of every identity the registry still names.
//
// Runs as:  npx tsx tests/identity-registry.smoke.mjs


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
const { getMlsRegistrationId } = await import("../src/app/lib/mls/index.ts");
const profiles = await import("../src/app/lib/profiles.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const { identityFor } = await import("../src/app/lib/identities/resolver.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");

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
  displayName: "Anna", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-15T00:00:00Z", keyType: "jwk",
};
localStorage.setItem("aregoland_identity", JSON.stringify(main));

// 2. A separated profile from before the registry: list row + put-away stand only.
const OLD = "old-profile-id";
localStorage.setItem("aregoland_profiles", JSON.stringify([
  { id: main.deviceId, name: "Persönlich", deviceId: main.deviceId, isSeparated: false, isHidden: false, createdAt: "2026-01-01T00:00:00Z" },
  { id: OLD, name: "Arbeit intern", deviceId: OLD, isSeparated: true, isHidden: false, createdAt: "2026-02-01T00:00:00Z" },
]));
localStorage.setItem("aregoland_active_profile_id", main.deviceId);
localStorage.setItem(`__p_${OLD}__aregoland_identity`, JSON.stringify({ deviceId: OLD, displayName: "Lena B." }));
localStorage.setItem(`__p_${OLD}__aregoland_al_id`, "AL-OLD-1");
localStorage.setItem(`__p_${OLD}__aregoland_profile`, JSON.stringify({ nickname: "x", avatarBase64: "data:image/png;base64,AAA" }));
profiles.ensureProfilesInitialized(main.deviceId);
const old = registry.getIdentity(OLD);
ok(!!old && old.nickname === "Lena B." && old.alId === "AL-OLD-1" && old.avatar === "data:image/png;base64,AAA"
  && old.deviceIds.length === 1 && old.deviceIds[0] === OLD && old.createdAt === "2026-02-01T00:00:00Z",
  "2: an existing separated profile is read in with its outward name, AL-ID, picture and device id");
ok(!registry.getIdentity(main.deviceId), "1: the profile under the main identity is no record");
ok(registry.listIdentities().length === 1, "1: the registry holds only the separated identity");
profiles.ensureProfilesInitialized(main.deviceId);
ok(registry.listIdentities().length === 1, "2: a second start adds nothing twice");

// 1. A new separated profile.
const a = await initializeKeyManager(main.deviceId, { privateKeyJwk });
const b = await profiles.createSeparatedProfile("Sonnenweg", "hash", main);
const bRec = registry.getIdentity(b.id);
ok(!!bRec && bRec.deviceIds[0] === b.deviceId && bRec.nickname === "Sonnenweg" && bRec.hidden === false,
  "1: a new separated profile stands in the registry with its own device id and name");

// 3. The resolver.
// 3301 (H5f): a new profile is made IN PLACE — the page stays the main identity.
ok(identityFor() === null && activeSignalIdentityId() === null, "3: no place → the page's own identity (main: B is made in place, no switch)");
profiles.switchProfile(main.deviceId);
ok(identityFor() === null, "3: on the main profile no place → the main identity (null)");
ok(identityFor({ kind: "haus", ref: "space-1" }) === null, "3: an unbound place → the main identity");
ok(registry.bindIdentity(b.id, "haus", "space-1"), "3: setup: bind space-1 to B");
ok(identityFor({ kind: "haus", ref: "space-1" }) === b.id, "3: a bound place → its identity, while the page runs under main");
ok(identityFor({ kind: "haus", ref: "space-2" }) === null && identityFor({ kind: "dating", ref: "space-1" }) === null,
  "3: the binding is for its kind + ref only");
ok(!registry.bindIdentity("nobody", "haus", "space-3"), "3: only a known identity can be bound");
ok(registry.bindIdentity(OLD, "haus", "space-1") && identityFor({ kind: "haus", ref: "space-1" }) === OLD
  && registry.listBindings().filter((x) => x.ref === "space-1").length === 1, "3: one place has one identity — a new binding replaces");
ok(registry.unbindIdentity("haus", "space-1") && identityFor({ kind: "haus", ref: "space-1" }) === null, "3: unbinding gives the place back to main");
const a2 = await initializeKeyManager(main.deviceId, { privateKeyJwk });
ok(a2.registrationId === a.registrationId && !a2.isNewIdentity && await getMlsRegistrationId("space-3301") === a.registrationId,
  "3: the identity store / MLS start without argument use the resolver's default (main)");

// 4. A switch leaves registry and bindings alone.
registry.bindIdentity(b.id, "haus", "space-1");
profiles.switchProfile(b.id);
ok(registry.listIdentities().length === 2 && identityFor({ kind: "haus", ref: "space-1" }) === b.id,
  "4: after a switch the registry and the bindings are the same");
ok(localStorage.getItem(`__p_${main.deviceId}__aregoland_identities`) === null
  && localStorage.getItem(`__p_${main.deviceId}__aregoland_identity_bindings`) === null,
  "4: the registry is never put away with a profile's stand");
profiles.switchProfile(main.deviceId);

// 5. Hidden mode.
profiles.setProfileHidden(b.id, true);
ok(registry.getIdentity(b.id)?.hidden === true, "5: hidden mode reaches the identity record");

// A binding to an identity that is gone decides nothing.
const raw = JSON.parse(localStorage.getItem("aregoland_identities"));
localStorage.setItem("aregoland_identities", JSON.stringify(raw.filter((r) => r.id !== b.id)));
ok(identityFor({ kind: "haus", ref: "space-1" }) === null, "3: a binding to an identity no longer here → main");
localStorage.setItem("aregoland_identities", JSON.stringify(raw));

// 3301 (F7): leaving the last place notes the day; using it again clears it.
registry.bindIdentity(b.id, "haus", "space-9");
registry.unbindIdentity("haus", "space-1");
ok(registry.leaveBinding("haus", "space-9") && typeof registry.getIdentity(b.id)?.leftAt === "string"
  && !registry.bindingFor("haus", "space-9"), "7: leaving its last place notes the day, the binding goes");
ok(!!registry.getIdentity(b.id), "7: the identity itself stays");
registry.bindIdentity(b.id, "haus", "space-10");
ok(registry.getIdentity(b.id)?.leftAt === null, "7: bound again, it is no longer left");

// 6. Delete B; the sweep keeps what the registry names.
await initializeSignal(OLD);
await profiles.deleteProfile(b.id, "hash", main);
await settle();
ok(!registry.getIdentity(b.id) && !registry.listBindings().some((x) => x.identityId === b.id),
  "6: deleting the profile drops its record and its bindings");
ok(!dbNames.has(signalDbName("aregoland-signal", b.id)), "6: B's Signal store goes");
localStorage.removeItem(`__p_${OLD}__aregoland_identity`);
localStorage.removeItem(`__p_${OLD}__aregoland_al_id`);
localStorage.removeItem(`__p_${OLD}__aregoland_profile`);
await sweepLeftSignalIdentities([main.deviceId]);
ok(dbNames.has(signalDbName("aregoland-signal", OLD)), "6: the sweep keeps the store of an identity the registry still names");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
