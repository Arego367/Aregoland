// 4483 — a store whose database connection the browser closed opens it anew.
//
// THE FINDING. kind's emulator took no picture from kind2 for hours (07.11):
// every incoming file reached `beginIncoming`, which threw „InvalidStateError:
// Failed to execute 'transaction' on 'IDBDatabase': The database connection is
// closing." `openDb` kept its first connection in a promise and gave it out
// again and again; the browser had closed it (its storage cleared, a disk
// error), and such a close sends no `versionchange` — only a `close` event,
// which nothing heard. The error is no refusal, so kind said nothing back and
// kind2 resent each picture without an end. The Signal, Olm, peer-bundle and
// reminder stores already forgot such a connection; the media and byte stores
// did not.
//
// WHAT IS MEASURED: for every store that keeps its connection, one call opens
// the database, the browser closes that connection (`close` event, every later
// transaction throws), and the next call opens it anew and succeeds.
//
// Counter-check: drop the `onclose` line in one store → its line goes red.
//
// Runs as:  npx tsx tests/idb-forced-close.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

globalThis.window = globalThis;
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }), only: (v) => ({ lower: v, upper: v }), lowerBound: (lower) => ({ lower }), upperBound: (upper) => ({ upper }) };

// ── IndexedDB stand-in: empty stores, and a connection the browser can close ──
const opened = new Map(); // database name → connections handed out, newest last
const later = (fn) => queueMicrotask(fn);
function request(result) {
  const req = { result, error: null };
  later(() => req.onsuccess?.({ target: req }));
  return req;
}
function emptyCursor() {
  const req = { result: null };
  later(() => req.onsuccess?.({ target: req }));
  return req;
}
function storeView() {
  const view = {
    get: () => request(undefined),
    getKey: () => request(undefined),
    getAll: () => request([]),
    getAllKeys: () => request([]),
    count: () => request(0),
    put: () => request(undefined),
    add: () => request(undefined),
    delete: () => request(undefined),
    clear: () => request(undefined),
    openCursor: () => emptyCursor(),
    openKeyCursor: () => emptyCursor(),
    index: () => view,
    indexNames: { contains: () => true },
    createIndex: () => view,
    keyPath: "id",
  };
  return view;
}
globalThis.indexedDB = {
  open(name) {
    const req = { result: null, error: null, transaction: { objectStore: () => storeView() } };
    later(() => {
      const db = {
        name,
        closed: false,
        objectStoreNames: { contains: () => true },
        createObjectStore: () => storeView(),
        close() { this.closed = true; },
        transaction() {
          if (this.closed) {
            const e = new Error("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.");
            e.name = "InvalidStateError";
            throw e;
          }
          const tx = { objectStore: () => storeView(), error: null };
          later(() => later(() => later(() => tx.oncomplete?.())));
          return tx;
        },
      };
      if (!opened.has(name)) opened.set(name, []);
      opened.get(name).push(db);
      req.result = db;
      req.onsuccess?.({ target: req });
    });
    return req;
  },
  deleteDatabase: () => request(undefined),
};

/** The browser closes the newest connection to `name`: no versionchange, only `close`. */
function browserCloses(name) {
  const db = opened.get(name)?.at(-1);
  if (!db) return false;
  db.closed = true;
  db.onclose?.({ target: db });
  return true;
}

const { beginIncoming } = await import("../src/app/lib/file-chunk-store.ts");
const { hasChatMedia } = await import("../src/app/lib/chat-media.ts");
const { hasMomentMedia } = await import("../src/app/lib/moment-media.ts");
const { hasDiaryMedia } = await import("../src/app/lib/diary-media.ts");
const { hasSavedReports } = await import("../src/app/lib/saved-reports.ts");
const { hasNestByteObject } = await import("../src/app/lib/nest/nest-byte-store.ts");
const { hasAttachment } = await import("../src/app/lib/group-attachments.ts");
const { getNestWindows } = await import("../src/app/lib/nest/nest-partial-store.ts");

let n = 0;
const cases = [
  ["file-chunk-store (incoming files)", () => beginIncoming({ tid: `t${++n}`, fileName: "a.png", fileMime: "image/png", size: 70, totalChunks: 1 })],
  ["chat-media", () => hasChatMedia("x")],
  ["moment-media", () => hasMomentMedia("x")],
  ["diary-media", () => hasDiaryMedia("x")],
  ["saved-reports", () => hasSavedReports()],
  ["nest-byte-store", () => hasNestByteObject("x")],
  ["group-attachments", () => hasAttachment("x")],
  ["nest-partial-store", () => getNestWindows("x")],
];

for (const [label, call] of cases) {
  const before = new Map([...opened].map(([k, v]) => [k, v.length]));
  let first = null;
  try { await call(); } catch (e) { first = e; }
  const name = [...opened.keys()].find((k) => opened.get(k).length > (before.get(k) ?? 0));
  if (!name) { ok(`${label}: opens a database at all${first ? ` (${first.message})` : ""}`, false); continue; }
  const count = opened.get(name).length;
  browserCloses(name);
  let second = null;
  try { await call(); } catch (e) { second = e; }
  ok(`${label}: after the browser closed „${name}", the next call opens it anew and works${second ? ` — threw ${second.name}: ${second.message}` : ""}`,
    !second && opened.get(name).length === count + 1);
}

if (failed) { console.log(`\n${failed} red`); process.exit(1); }
console.log("\nall green");
