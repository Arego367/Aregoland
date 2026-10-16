// 3347c — two own devices merged back to back, one of them carrying a bundle.
//
// THE FINDING (review 3345, item 1). `mergeDevice` read the roster, then
// awaited `learnPeerBundleOffer`, then wrote the map it had read BEFORE the
// await. A sibling merged while the bundle was being learned was overwritten
// by that stale copy and fell out of the own device list. And a list that
// could not be written after the bundle was learned dropped the
// „bundle learned" event: the next copy finds the bundle known
// (`learned: false`), so the house push to that device never started.
//
// WHAT IS MEASURED:
//   1. B (with a real bundle) and C (paired, no bundle) merged at the same
//      time → both stand in the roster afterwards.
//   2. The roster write fails right after a bundle was learned → the
//      `OWN_DEVICE_BUNDLE_LEARNED_EVENT` still fires once.
//
// COUNTER-CHECK: the old order (map read before the await, event after the
// write) is red on both points.
//
// Runs as:  npx tsx tests/roster-merge-race.smoke.mjs

const ls = new Map();
let failWrite = null;
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { if (k === failWrite) throw new Error("QuotaExceededError"); ls.set(k, String(v)); },
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

// IndexedDB stand-in (as in space-bundle-exchange.smoke.mjs): the peer bundle
// store is where a learned bundle goes.
const idbRows = new Map();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
// `holdOpen` parks every open until released — that is how the run holds B
// INSIDE the bundle learn while C is merged, on every run the same way.
let holdOpen = null;
let openReached = () => {};
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    openReached();
    (holdOpen ?? Promise.resolve()).then(() => {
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

const { canonicalBundleString } = await import("../src/app/lib/signal/key-manager.ts");
const { deriveDeviceIdFromJwk, signData, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { KeyHelper } = await import("@privacyresearch/libsignal-protocol-typescript");
const { initAccountDevices, getAccountRoster, recordPairedAccountDevice, OWN_DEVICE_BUNDLE_LEARNED_EVENT, ROSTER_KEY } =
  await import("../src/app/lib/account-devices.ts");
const { applySyncState } = await import("../src/app/lib/sync-engine.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString("base64");

/** An own device: account key plus real libsignal bundle material. */
async function makeDevice() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const identityKeyPair = await KeyHelper.generateIdentityKeyPair();
  const signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, 1);
  const unsigned = {
    v: 1, deviceId,
    signalIdentityKey: b64(identityKeyPair.pubKey),
    registrationId: KeyHelper.generateRegistrationId(),
    signedPreKeyId: 1,
    signedPreKey: b64(signedPreKey.keyPair.pubKey),
    signedPreKeySignature: b64(signedPreKey.signature),
  };
  const accountSig = await signData({ privateKeyJwk }, canonicalBundleString(unsigned));
  return { deviceId, publicKeyJwk, privateKeyJwk, bundle: { ...unsigned, accountSig } };
}

const self = await makeDevice();
ls.set("aregoland_identity", JSON.stringify({
  deviceId: self.deviceId, publicKeyJwk: self.publicKeyJwk, privateKeyJwk: self.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
}));
initAccountDevices();

const upsert = (item) =>
  applySyncState({ type: "sync_state", full: false, maxSeq: 0, pots: { account_device: [item] }, ts: new Date().toISOString() });
const inRoster = (id) => getAccountRoster().some((d) => d.deviceId === id);

let learnedEvents = [];
globalThis.addEventListener(OWN_DEVICE_BUNDLE_LEARNED_EVENT, (e) => learnedEvents.push(e.detail?.deviceId));

// ── 1. Two siblings at the same time ───────────────────────────────────────
{
  const b = await makeDevice();
  const c = await makeDevice();
  const stamp = new Date(Date.now() - 1000).toISOString();
  let release;
  holdOpen = new Promise((r) => { release = r; });
  const bInside = new Promise((r) => { openReached = r; });
  const bRun = upsert({ deviceId: b.deviceId, publicKeyJwk: b.publicKeyJwk, isMain: false, updatedAt: stamp, signalBundle: b.bundle });
  await bInside; // B has read the roster and waits in the bundle store
  const cSaved = await recordPairedAccountDevice(c.deviceId, c.publicKeyJwk);
  ok(cSaved === true && inRoster(c.deviceId), "C (paired) is in the roster while B's bundle is still being learned");
  release();
  holdOpen = null;
  openReached = () => {};
  await bRun;
  ok(inRoster(b.deviceId), "B (with bundle) is in the roster afterwards");
  ok(inRoster(c.deviceId), "C is STILL in the roster after B was written (no stale map written back)");
  ok(learnedEvents.includes(b.deviceId), "B's bundle was learned and announced");
}

// ── 2. The write fails after the bundle was learned ─────────────────────────
{
  const d = await makeDevice();
  learnedEvents = [];
  failWrite = ROSTER_KEY;
  await upsert({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: new Date(Date.now() - 1000).toISOString(), signalBundle: d.bundle });
  failWrite = null;
  ok(!inRoster(d.deviceId), "the roster write failed: D is not in the list (precondition)");
  ok(learnedEvents.filter((id) => id === d.deviceId).length === 1,
     "the learned bundle is announced anyway — a later copy finds it known and could not start the push");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nroster-merge-race: all green");
