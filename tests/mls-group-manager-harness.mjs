// 1321 — Harness for the MLS mirror tests: runs the REAL group-manager.ts in Node.
//
// The five MLS smokes (self-removal-resync, self-removal-teardown,
// remove-forward-secrecy, resync-epoch, clientconfig-reload) used to rebuild our
// glue from src/app/lib/mls/group-manager.ts on top of ts-mls. A bug in ts-mls
// would have shown, a bug in OUR code would not — and ours is the code we change.
// This harness lets them call the exported group-manager functions instead.
//
// What it provides, and nothing more:
//   * an in-memory IndexedDB (only what group-store.ts and cloud-exporter-cache.ts
//     use: open/upgrade, one object store with keyPath, put/get/delete/getAll,
//     transaction oncomplete). Every simulated device shares it; the record key is
//     `${spaceId}::${registrationId}`, so distinct registrationIds keep the devices
//     apart exactly as in the app.
//   * an in-memory localStorage (the private KeyPackage bag of key-package.ts).
//   * `makeDevice(identity, registrationId)` — generates ONE KeyPackage with the
//     app's own generateKeyPackageBatch and stores its private half in the bag,
//     the way the app does before bootstrap/join.
//
// No third-party shim (P2): the surface group-manager touches is small enough to
// build here. Run the tests with `npx tsx` (group-manager.ts is TypeScript).

import { Worker } from 'node:worker_threads';

// ── Watchdog: a hang is a red, not a wait ────────────────────────────────────
// A broken group-manager can make ts-mls spin SYNCHRONOUSLY (measured at 1321a:
// without the 596d gate, joinGroupExternal(resync) gets leaf index -1 and
// treemath.directPath never reaches the root — an endless loop whose array grows
// until the heap is gone). A Promise.race deadline cannot fire while the main
// thread spins. So the watch sits in a worker thread: `guard(label, fn)` posts the
// deadline before the call — the message reaches the worker even while the main
// thread is blocked — and the worker kills the process with the label on stderr.
// Without this the gate would only see „HAENGER" after SMOKE_TIMEOUT, having
// filled memory on the way.
const GUARD_MS = Number(process.env.MLS_GUARD_MS ?? 20000);
const watchdog = new Worker(
  `const { parentPort } = require('node:worker_threads');
   const fs = require('node:fs');
   let timer = null;
   parentPort.on('message', (m) => {
     if (timer) { clearTimeout(timer); timer = null; }
     if (m.label) timer = setTimeout(() => {
       fs.writeSync(2, '\\nX HUNG: "' + m.label + '" did not return within ' + m.ms + ' ms — killed (red)\\n');
       process.kill(process.pid, 'SIGKILL');
     }, m.ms);
   });`,
  { eval: true },
);
watchdog.unref();

/** Runs one group-manager call under the watchdog. Every module call in the
 *  MLS mirror tests goes through here. */
export async function guard(label, fn) {
  watchdog.postMessage({ label, ms: GUARD_MS });
  try {
    return await fn();
  } finally {
    watchdog.postMessage({});
  }
}

const idbStores = new Map(); // `${db}/${store}` → { keyPath, rows: Map }

function makeRequest() {
  return { result: undefined, error: null, onsuccess: null, onerror: null };
}

function openDbObject(dbName) {
  const storeOf = (name) => {
    const s = idbStores.get(`${dbName}/${name}`);
    if (!s) throw new Error(`fake IDB: store ${dbName}/${name} missing`);
    return s;
  };
  const objectStoreApi = (name, tx) => {
    const s = storeOf(name);
    const op = (fn) => {
      const req = makeRequest();
      tx._pending++;
      queueMicrotask(() => {
        req.result = fn();
        req.onsuccess?.();
        tx._settle();
      });
      return req;
    };
    return {
      // Structured clone keeps a stored record independent of the caller's object.
      put: (value) => op(() => { s.rows.set(value[s.keyPath], structuredClone(value)); return value[s.keyPath]; }),
      get: (key) => op(() => (s.rows.has(key) ? structuredClone(s.rows.get(key)) : undefined)),
      delete: (key) => op(() => { s.rows.delete(key); return undefined; }),
      getAll: () => op(() => [...s.rows.values()].map((v) => structuredClone(v))),
      createIndex: () => {},
    };
  };
  return {
    objectStoreNames: { contains: (n) => idbStores.has(`${dbName}/${n}`) },
    createObjectStore: (n, opts) => {
      idbStores.set(`${dbName}/${n}`, { keyPath: opts?.keyPath ?? 'key', rows: new Map() });
      return { createIndex: () => {} };
    },
    transaction: () => {
      const tx = {
        oncomplete: null,
        onerror: null,
        _pending: 0,
        _settle() {
          tx._pending--;
          if (tx._pending === 0) queueMicrotask(() => tx.oncomplete?.());
        },
        objectStore: (n) => objectStoreApi(n, tx),
      };
      return tx;
    },
    close: () => {},
  };
}

globalThis.indexedDB = {
  open: (name) => {
    const req = makeRequest();
    queueMicrotask(() => {
      req.result = openDbObject(name);
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: (k) => { ls.delete(k); },
  clear: () => ls.clear(),
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};

const gmRaw = await import('../src/app/lib/mls/group-manager.ts');
/** The real group-manager module, every exported function run under `guard`
 *  (label: function name + registrationId of the calling device). */
export const gm = new Proxy(gmRaw, {
  get(target, key) {
    const v = target[key];
    if (typeof v !== 'function') return v;
    return (...args) => guard(`group-manager.${String(key)} (registrationId ${args[0]?.registrationId ?? args[1]})`, () => v(...args));
  },
});
const kp = await import('../src/app/lib/mls/key-package.ts');
const store = await import('../src/app/lib/mls/group-store.ts');
export const mls = await import('ts-mls');
export const { bytesToBase64, base64ToBytes, loadMlsGroupRecord, saveMlsGroupRecord } = store;

/** A simulated device: identity (= basic-credential bytes = deviceId), its
 *  registrationId (the record key half) and one fresh own KeyPackage whose
 *  private half sits in the bag, ready for bootstrapGroup / joinFromWelcome. */
export async function makeDevice(identity, registrationId) {
  const [pkg] = await kp.generateKeyPackageBatch(identity, 1);
  kp.storePrivatePackages([pkg]);
  return { identity, registrationId, keyPackage: pkg.encodedPublic };
}

/** Founder bootstraps the space's group through the real bootstrapGroup. */
export async function bootstrap(dev, spaceId) {
  return gm.bootstrapGroup({
    myDeviceId: dev.identity,
    registrationId: dev.registrationId,
    spaceId,
    encodedKeyPackage: dev.keyPackage,
  });
}

/** `adder` adds `joiner` through the real commitAddMembers; the joiner joins
 *  through the real joinFromWelcome. Returns the add's commit (for the other,
 *  already-present members) and the new epoch. */
export async function addAndJoin(adder, joiner, spaceId) {
  const res = await gm.commitAddMembers({
    spaceId,
    registrationId: adder.registrationId,
    addKeyPackages: [joiner.keyPackage],
  });
  if (!res.welcomeBytes) throw new Error(`harness: add of ${joiner.identity} produced no welcome`);
  await gm.joinFromWelcome({
    myDeviceId: joiner.identity,
    registrationId: joiner.registrationId,
    spaceId,
    welcome: bytesToBase64(res.welcomeBytes),
    ownKeyPackage: joiner.keyPackage,
  });
  return { commit: bytesToBase64(res.commitBytes), newEpoch: res.newEpoch };
}

/** Loads a device's persisted ts-mls state straight from the store — for
 *  assertions only (the ratchet tree, the epoch), never to drive the flow. */
export async function persistedState(dev, spaceId) {
  const rec = await loadMlsGroupRecord(spaceId, dev.registrationId);
  if (!rec) return null;
  const [state] = mls.decodeGroupState(base64ToBytes(rec.encodedState), 0);
  return state;
}

/** Identities (deviceIds) of all leaves in a ratchet tree. */
export function treeIdentities(tree) {
  const dec = new TextDecoder();
  const out = [];
  for (const node of tree ?? []) {
    if (!node || node.nodeType !== 'leaf') continue;
    const cred = node.leaf?.credential;
    if (cred?.credentialType === 'basic' && cred.identity) out.push(dec.decode(cred.identity));
  }
  return out;
}

export function makeExpect() {
  const r = { failed: false };
  r.expect = (label, actual, expected) => {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) {
      console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`);
      r.failed = true;
    } else {
      console.log(`OK ${label}`);
    }
  };
  return r;
}
