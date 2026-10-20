// 3425bh — the Signal store keeps one connection and does not rewrite what
// did not change.
//
// THE FINDING THIS RUN HOLDS DOWN. A 20 MB file from a browser reached the
// Linux app minutes after the browser had sent it. Measured in the AppImage's
// WebKitGTK: 20.8 ms per Signal decrypt, 2.1 ms of it libsignal itself — the
// rest was `SignalStore`: every get/put opened its own IndexedDB connection
// (and never closed it), and `saveIdentity`, which libsignal calls on EVERY
// encrypt and decrypt, wrote the same peer key again each time. A file is a
// Signal message per 10.5 KB chunk.
//
// WHAT IS MEASURED (an IndexedDB stand-in that counts opens, reads and writes
// and fires `versionchange` like a browser):
//   1. Many messages' worth of store calls open ONE connection per database.
//   2. Saving an unchanged identity writes nothing; a changed one is written
//      and reported as a key change.
//   3. Session and identity reads after the first come from memory. Session
//      states from decrypts are collected and written in ONE transaction
//      (WebKitGTK syncs the disk per commit); by the timer without anyone
//      asking; and an ENCRYPT is on disk before it returns — before its frame
//      can leave (real libsignal through session-manager).
//   4. Deleting the database (account wipe, identity sweep) is not blocked by
//      the kept connection, and nothing read or collected before survives it;
//      a removed session is not written back by a collected state either.
//   5. The learned peer bundle: read once, handed out as a copy.
//
// Runs as:  npx tsx tests/signal-store-connection.smoke.mjs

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

// IndexedDB stand-in (no third-party fake: needs Aras' approval). Counts per
// database: opens, reads and writes per store; open connections get
// `versionchange` on deleteDatabase, and a connection still open then blocks it.
const rows = new Map();
const SEP = String.fromCharCode(0);
const rowKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
const stats = { opens: new Map(), reads: new Map(), writes: new Map(), commits: new Map(), blocked: 0 };
const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
const conns = new Map();
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      bump(stats.opens, dbName);
      const conn = {
        closed: false,
        close() { this.closed = true; },
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        transaction: (storeName, mode) => {
          if (conn.closed) throw new Error("InvalidStateError: connection closed");
          if (mode === "readwrite") bump(stats.commits, storeName);
          const tx = {};
          let pending = 0;
          const done = () => { if (--pending === 0) queueMicrotask(() => tx.oncomplete?.()); };
          tx.objectStore = () => ({
            get: (key) => {
              const r = {}; pending++; bump(stats.reads, storeName);
              queueMicrotask(() => { r.result = rows.get(rowKey(dbName, storeName, key)); r.onsuccess?.(); done(); });
              return r;
            },
            put: (value, key) => {
              pending++; bump(stats.writes, storeName);
              queueMicrotask(() => { rows.set(rowKey(dbName, storeName, key), structuredClone(value)); done(); });
              return {};
            },
            delete: (key) => {
              pending++; bump(stats.writes, storeName);
              queueMicrotask(() => { rows.delete(rowKey(dbName, storeName, key)); done(); });
              return {};
            },
          });
          return tx;
        },
      };
      if (!conns.has(dbName)) conns.set(dbName, []);
      conns.get(dbName).push(conn);
      req.result = conn;
      req.onsuccess?.();
    });
    return req;
  },
  deleteDatabase: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const open = (conns.get(dbName) ?? []).filter((c) => !c.closed);
      for (const c of open) c.onversionchange?.({});
      if ((conns.get(dbName) ?? []).some((c) => !c.closed)) { stats.blocked++; req.onblocked?.(); return; }
      for (const k of [...rows.keys()]) if (k.startsWith(dbName + SEP)) rows.delete(k);
      req.onsuccess?.();
    });
    return req;
  },
  databases: async () => [...conns.keys()].map((name) => ({ name, version: 1 })),
};

const { SignalStore } = await import("../src/app/lib/signal/signal-store.ts");
const { getSessionCipher, signalEncryptBytes, signalDecryptBytes } = await import("../src/app/lib/signal/session-manager.ts");
const { KeyHelper, SessionBuilder, SignalProtocolAddress } = await import("@privacyresearch/libsignal-protocol-typescript");
const { storeLearnedBundle, getLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deleteDb = (name) => new Promise((resolve) => {
  const req = indexedDB.deleteDatabase(name);
  req.onsuccess = () => resolve("deleted");
  req.onblocked = () => resolve("blocked");
});

const DB = "aregoland-signal";
const store = new SignalStore(null);
const key = (n) => new Uint8Array(33).fill(n).buffer;
const PEER = "peer-3425bh.1";

// The peer's first key, as libsignal's first save after a first-use grant.
store.allowFirstUseFor("peer-3425bh");
ok((await store.saveIdentity(PEER, key(7))) === false, "setup: the first key is saved, no key change");
await store.storeSession(PEER, "session-0");

// 1. + 2. + 3. — 200 messages' worth of what libsignal calls per message.
const writesBefore = stats.writes.get("identitykeys") ?? 0;
const readsBefore = (stats.reads.get("identitykeys") ?? 0) + (stats.reads.get("sessions") ?? 0);
for (let i = 1; i <= 200; i++) {
  await store.loadSession(PEER);
  await store.isTrustedIdentity("peer-3425bh", key(7), 1);
  await store.saveIdentity(PEER, key(7));
  await store.storeSession(PEER, `session-${i}`);
}
ok(stats.opens.get(DB) === 1, `1: one connection for 200 messages (opened ${stats.opens.get(DB)}×)`);
ok((stats.writes.get("identitykeys") ?? 0) === writesBefore, "2: an unchanged identity is not written again");
const readsAfter = (stats.reads.get("identitykeys") ?? 0) + (stats.reads.get("sessions") ?? 0);
ok(readsAfter === readsBefore, `3: identity and session reads come from memory (${readsAfter - readsBefore} reads)`);
ok((await store.loadSession(PEER)) === "session-200", "3: the next read returns the newest state");
const commitsBefore = stats.commits.get("sessions") ?? 0;
await store.flushSessions();
ok(rows.get(rowKey(DB, "sessions", PEER)) === "session-200", "3: after the flush IndexedDB holds the newest state");
ok((stats.commits.get("sessions") ?? 0) - commitsBefore <= 1 && (stats.commits.get("sessions") ?? 0) <= 2,
  `3: 201 session states written in ${stats.commits.get("sessions")} transaction(s), not 201`);
await store.storeSession(PEER, "session-timer");
await sleep(350);
ok(rows.get(rowKey(DB, "sessions", PEER)) === "session-timer", "3: a collected state is written by the timer without anyone flushing");

// 3. The encrypt path: real libsignal through session-manager, two stores.
{
  const mk = async (id) => { const st = new SignalStore(id); await st.init(await KeyHelper.generateIdentityKeyPair(), KeyHelper.generateRegistrationId()); return st; };
  const A = await mk("enc-a"), B = await mk("enc-b");
  const pre = await KeyHelper.generatePreKey(1); await B.storePreKey(1, pre.keyPair);
  const spk = await KeyHelper.generateSignedPreKey(await B.getIdentityKeyPair(), 2); await B.storeSignedPreKey(2, spk.keyPair);
  A.allowFirstUseFor("bob"); B.allowFirstUseFor("alice");
  await new SessionBuilder(A, new SignalProtocolAddress("bob", 1)).processPreKey({
    registrationId: await B.getLocalRegistrationId(), identityKey: (await B.getIdentityKeyPair()).pubKey,
    signedPreKey: { keyId: 2, publicKey: spk.keyPair.pubKey, signature: spk.signature }, preKey: { keyId: 1, publicKey: pre.keyPair.pubKey } });
  const toBob = getSessionCipher(A, "bob");
  const pt = new Uint8Array(64).fill(1);
  const m0 = await signalEncryptBytes(toBob, pt);
  ok(rows.get(rowKey("aregoland-signal.enc-a", "sessions", "bob.1")) === (await A.loadSession("bob.1")),
    "3: an encrypt's new state is on disk when it returns");
  await signalDecryptBytes(getSessionCipher(B, "alice"), m0);
  const m1 = await signalEncryptBytes(toBob, pt);
  ok(rows.get(rowKey("aregoland-signal.enc-a", "sessions", "bob.1")) === (await A.loadSession("bob.1")),
    "3: and again for the next one");
  const back = await signalDecryptBytes(getSessionCipher(B, "alice"), m1);
  ok(back.length === 64 && back[0] === 1, "3: the messages still decrypt");
}

// 4. A removed session is not brought back by a collected state.
await store.storeSession("gone-3425bh.1", "collected");
await store.removeSession("gone-3425bh");
await sleep(350);
ok(!rows.has(rowKey(DB, "sessions", "gone-3425bh.1")), "4: removeSession drops a collected state too");

// The peer re-keyed: its new account-signed bundle names the new key.
const b64 = (buf) => Buffer.from(buf).toString("base64");
await storeLearnedBundle("peer-3425bh", { v: 1, deviceId: "peer-3425bh", signalIdentityKey: b64(key(8)), registrationId: 8 });
const writesBeforeRekey = stats.writes.get("identitykeys") ?? 0;
ok((await store.saveIdentity(PEER, key(8))) === true, "2: a changed key is reported as a key change");
ok((stats.writes.get("identitykeys") ?? 0) === writesBeforeRekey + 1, "2: and written");

// 4. The account wipe deletes the database while the store holds it open.
ok((await deleteDb(DB)) === "deleted", "4: deleteDatabase is not blocked by the kept connection");
ok(stats.blocked === 0, "4: no blocked delete");
ok((await store.loadSession(PEER)) === undefined, "4: a session read before the delete does not survive it");
await store.storeSession(PEER, "collected-before-wipe");
ok((await deleteDb(DB)) === "deleted", "4: a second delete with a collected state is not blocked either");
await sleep(350);
ok(!rows.has(rowKey(DB, "sessions", PEER)) && (await store.loadSession(PEER)) === undefined,
  "4: a state collected before the delete is not written into the deleted database");
ok(stats.opens.get(DB) >= 2, "4: the next access opens a fresh connection");

// 5. The learned bundle.
const bundleReadsBefore = stats.reads.get("bundles") ?? 0;
const bundle = { v: 1, deviceId: "peer-3425bh", signalIdentityKey: "AAAA", registrationId: 7 };
await storeLearnedBundle("peer-3425bh", bundle);
const r1 = await getLearnedBundle("peer-3425bh");
r1.signalIdentityKey = "changed by a caller";
const r2 = await getLearnedBundle("peer-3425bh");
ok(r2?.signalIdentityKey === "AAAA", "5: a caller changing its copy does not change the bundle");
ok((stats.reads.get("bundles") ?? 0) === bundleReadsBefore && stats.opens.get("aregoland-signal-peer-bundles") === 1,
  "5: read from memory after the store, one connection");
ok((await deleteDb("aregoland-signal-peer-bundles")) === "deleted", "5: its delete is not blocked either");
ok((await getLearnedBundle("peer-3425bh")) === null, "5: and the bundle is gone with it");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nsignal-store-connection: all checks passed");
