// 3425bh — the parts of a received file stay until the bytes are stored.
//
// THE FINDING. On Linux (WebKitGTK) a 20 MB file from a browser arrived, but
// after an app restart its bubble said „Wird geladen …“ for ever. Measured in
// the AppImage's WebKit: `finishIncoming` assembled the file from the parts in
// IndexedDB and then deleted them. In WebKit a blob read from IndexedDB points
// at the database's own file — deleted, the assembled blob was dead
// (`NotFoundError` on read). Sealing it into the media store failed, the
// message went into the history without a `mediaId`, and only the in-memory
// blob made the bubble look right until the restart. Chromium keeps such a
// blob alive, which is why no other platform showed it.
//
// WHAT IS MEASURED (real file-chunk-store, real P2PManager receive path):
//   1. `finishIncoming` returns the file and leaves the parts; `dropIncoming`
//      removes parts and record.
//   2. A file received by the P2PManager: while the message handler stores the
//      bytes, the parts are still there and the blob reads completely; once the
//      handler is done, the parts are gone.
//
// Counter-check: delete the transfer in `finishIncoming` again → 1 and 2 go red.
//
// Runs as:  npx tsx tests/received-file-parts.smoke.mjs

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

// ── IndexedDB stand-in (as in chat-file-transfer.smoke.mjs) ─────────────────
/** Schlüssel-Ordnung wie IndexedDB: Zahl < Zeichenkette < Feld (elementweise). */
function cmpKey(a, b) {
  const rank = (k) => (typeof k === "number" ? 0 : typeof k === "string" ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (rank(a) === 2) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return -1;
      if (i >= b.length) return 1;
      const c = cmpKey(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

globalThis.IDBKeyRange = {
  bound: (lower, upper) => ({ lower, upper }),
};

const stores = new Map(); // name → { keyPath, rows: Map<serialisierterSchlüssel, {key, value}> }

function keyOf(keyPath, value) {
  return Array.isArray(keyPath) ? keyPath.map((p) => value[p]) : value[keyPath];
}

function makeStore(name, keyPath) {
  if (!stores.has(name)) stores.set(name, { keyPath, rows: new Map() });
  const st = stores.get(name);
  const sorted = () => [...st.rows.values()].sort((x, y) => cmpKey(x.key, y.key));
  const inRange = (k, range) =>
    !range || (cmpKey(k, range.lower) >= 0 && cmpKey(k, range.upper) <= 0);

  const cursorOver = (range, withValue) => {
    const req = {};
    queueMicrotask(() => {
      const hits = sorted().filter((r) => inRange(r.key, range));
      let i = 0;
      const step = () => {
        if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
        const row = hits[i++];
        req.result = {
          key: row.key,
          primaryKey: row.key,
          value: withValue ? row.value : undefined,
          continue: () => queueMicrotask(step),
        };
        req.onsuccess?.();
      };
      step();
    });
    return req;
  };

  return {
    put: (value) => {
      // 3375de: a store that refuses Blobs, as WebKit's in-memory ones do
      // (Safari private browsing, an app's non-persistent store).
      if (refuseBlobs && value && value.blob instanceof Blob) {
        const e = new Error("Error preparing Blob/File data to be stored in object store");
        e.name = "UnknownError";
        throw e;
      }
      const k = keyOf(st.keyPath, value);
      st.rows.set(JSON.stringify(k), { key: k, value });
      return {};
    },
    get: (k) => {
      const req = {};
      queueMicrotask(() => { req.result = st.rows.get(JSON.stringify(k))?.value; req.onsuccess?.(); });
      return req;
    },
    delete: (k) => { st.rows.delete(JSON.stringify(k)); return {}; },
    openCursor: (range) => cursorOver(range, true),
    openKeyCursor: (range) => cursorOver(range, false),
  };
}

let refuseBlobs = false;
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      const created = new Set();
      const db = {
        objectStoreNames: { contains: (n) => created.has(n) || stores.has(n) },
        createObjectStore: (n, opts) => { created.add(n); return makeStore(n, opts.keyPath); },
        transaction: (names) => {
          const list = Array.isArray(names) ? names : [names];
          const tx = {
            objectStore: (n) => makeStore(n, stores.get(n)?.keyPath),
            _names: list,
          };
          // Erst nach den Mikro-Aufgaben der Operationen abschließen.
          queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())));
          return tx;
        },
        onversionchange: null,
      };
      req.result = db;
      req.transaction = { objectStore: (n) => makeStore(n, stores.get(n)?.keyPath) };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};


const { beginIncoming, appendIncomingChunk, finishIncoming, dropIncoming, chunkCountForSize, readChunkBase64,
  base64ToBytes, WIRE_CHUNK_RAW, PART_CHUNKS } = await import("../src/app/lib/file-chunk-store.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

const rowsOf = (name) => stores.get(name)?.rows.size ?? 0;
const SIZE = PART_CHUNKS * WIRE_CHUNK_RAW + WIRE_CHUNK_RAW * 3 + 77; // two parts
const source = new Uint8Array(SIZE);
for (let i = 0; i < SIZE; i++) source[i] = (i * 13 + (i >> 9)) & 0xff;
const sourceBlob = new Blob([source]);
const total = chunkCountForSize(SIZE);
const same = async (blob) => {
  const got = new Uint8Array(await blob.arrayBuffer());
  return got.length === SIZE && got.every((b, i) => b === source[i]);
};

// ── 1. the store ────────────────────────────────────────────────────────────
{
  await beginIncoming({ tid: "s1", fileName: "a.bin", fileMime: "application/octet-stream", size: SIZE, totalChunks: total });
  for (let i = 0; i < total; i++) await appendIncomingChunk("s1", i, base64ToBytes(await readChunkBase64(sourceBlob, i)));
  const blob = await finishIncoming("s1");
  ok("1: finishIncoming returns the whole file", !!blob && (await same(blob)));
  ok(`1: …and leaves its parts lying (${rowsOf("parts")} parts)`, rowsOf("parts") === 2);
  await dropIncoming("s1");
  ok("1: dropIncoming removes parts and record", rowsOf("parts") === 0 && rowsOf("meta") === 0);
}

// ── 2. the P2PManager receive path ──────────────────────────────────────────
{
  const m = new P2PManager();
  m.encryptForConn = async (_c, text) => text;
  const ROOM = "aaaaaaaaaaaa:bbbbbbbbbbbb";
  const c = { roomId: ROOM, channel: { readyState: "open", send() {} }, sessionKey: {} };
  let partsWhileStoring = -1;
  let readWhileStoring = null; // null until the handler has read the blob
  let handlerDone = false;
  m.onMessage(async (_room, msg) => {
    partsWhileStoring = rowsOf("parts");
    readWhileStoring = !!msg.fileBlob && (await same(msg.fileBlob));
    await new Promise((r) => setTimeout(r, 30)); // the media store writing
    handlerDone = true;
    return { kind: "no", why: "smoke" };
  });
  await m.beginStreamingFile(c, { _t: "file_start", chunkId: "f2", fileName: "b.bin", fileMime: "application/octet-stream", size: SIZE, totalChunks: total });
  for (let i = 0; i < total; i++) {
    await m.takeStreamingChunk(c, { _t: "file_chunk", chunkId: "f2", idx: i, data: await readChunkBase64(sourceBlob, i) });
  }
  // The receive path hands the file to the handler without waiting for it.
  for (let i = 0; i < 100 && readWhileStoring === null; i++) await new Promise((r) => setTimeout(r, 10));
  ok(`2: while the handler stores the bytes the parts are there (${partsWhileStoring})`, partsWhileStoring === 2);
  ok("2: …and the blob reads completely", readWhileStoring === true);
  for (let i = 0; i < 50 && !(handlerDone && rowsOf("parts") === 0); i++) await new Promise((r) => setTimeout(r, 10));
  ok("2: once the handler is done the parts are gone", handlerDone && rowsOf("parts") === 0 && rowsOf("meta") === 0);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nreceived-file-parts: all checks passed");
process.exit(0);
