// 3406 — diary media at rest.
//
// Diary photos and voice notes must not lie in IndexedDB as plaintext
// DataURLs. They are sealed with the device's non-extractable at-rest key
// (`media-at-rest.ts`, the same key as chat media); `id`, `kind` and
// `storedAt` stay open for the indexes. Every reader (display, sync, cloud
// backup, export) goes through `getDiaryMedia` and gets plaintext; legacy
// plaintext records keep working and are re-sealed on first read.
//
// Mutant (tests/mutants/tests/diary-media-at-rest.smoke.mjs.patch): the put
// writes the plaintext record instead of the sealed one.
//
// Run:  npx tsx tests/diary-media-at-rest.smoke.mjs

let failed = 0;
const ok = (label, cond, extra) => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || extra === undefined ? "" : `  (${JSON.stringify(extra)})`));
  if (!cond) failed++;
};
const settle = () => new Promise((r) => setTimeout(r, 20));

// ── Browser stand-ins ───────────────────────────────────────────────────────
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: (k) => { ls.delete(k); },
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};

// IndexedDB: several databases, values by structured clone (keeps a CryptoKey
// non-extractable), key cursors over the `storedAt` and `kind` indexes, and a
// transaction that completes only after all of its requests.
const dbs = new Map(); // name -> Map(storeName -> { keyPath, rows: Map })
function makeStore(def) {
  return (tx) => {
    const req = (fn) => {
      const r = {};
      tx._pending++;
      queueMicrotask(() => {
        try { r.result = fn(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); }
        tx._pending--;
      });
      return r;
    };
    const keyOf = (v, k) => (k !== undefined ? k : v[def.keyPath]);
    const cursor = (hits) => {
      const r = {};
      let i = 0;
      tx._pending++;
      const step = () => queueMicrotask(() => {
        if (i >= hits.length) { r.result = null; r.onsuccess?.(); tx._pending--; return; }
        r.result = { ...hits[i++], continue: step };
        r.onsuccess?.();
      });
      step();
      return r;
    };
    return {
      put: (v, k) => req(() => { def.rows.set(keyOf(v, k), structuredClone(v)); return keyOf(v, k); }),
      get: (k) => req(() => (def.rows.has(k) ? structuredClone(def.rows.get(k)) : undefined)),
      getKey: (k) => req(() => (def.rows.has(k) ? k : undefined)),
      delete: (k) => req(() => { def.rows.delete(k); }),
      indexNames: { contains: (n) => def.indexes.has(n) },
      createIndex: (n) => { def.indexes.add(n); },
      index: (n) => ({
        openKeyCursor: (range) => cursor([...def.rows.values()]
          .filter((v) => !range || v[n] === range.only)
          .map((v) => ({ key: v[n], primaryKey: v.id }))),
      }),
    };
  };
}
globalThis.indexedDB = {
  open(name) {
    const req = {};
    queueMicrotask(() => {
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      const stores = dbs.get(name);
      const db = {
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore: (s, opts) => {
          stores.set(s, { keyPath: opts?.keyPath, rows: new Map(), indexes: new Set() });
          return makeStore(stores.get(s))({ _pending: 0 });
        },
        transaction: () => {
          const tx = { _pending: 0 };
          tx.objectStore = (s) => makeStore(stores.get(s))(tx);
          const check = () => (tx._pending === 0 ? tx.oncomplete?.() : setTimeout(check, 0));
          setTimeout(check, 0);
          return tx;
        },
        close() {},
      };
      req.result = db;
      req.transaction = { objectStore: (s) => makeStore(stores.get(s))({ _pending: 0 }) };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { only: (v) => ({ only: v }) };

const media = await import("../src/app/lib/diary-media.ts");
const { putDiaryMedia, getDiaryMedia, listDiaryMediaMeta, listDiaryPhotoIds, getDiaryMediaView, diaryBinarySource } = media;

const rawMedia = () => dbs.get("aregoland-diary-media").get("media").rows;
const SECRET = "VEFHRUJVQ0gtRk9UTy1CWVRFUw"; // base64 marker that must never lie in the store
const PHOTO = `data:image/jpeg;base64,${SECRET}`;
const PREVIEW = "data:image/jpeg;base64,UFJFVklFVy1TRUNSRVQ";
const VOICE = "data:audio/webm;base64,U1RJTU1FLVNFQ1JFVA";
const stamp = "2026-10-18T00:00:00.000Z";
const flat = (row) => JSON.stringify(row, (_k, v) => (v instanceof ArrayBuffer ? Buffer.from(v).toString("latin1") : v));

// ── 1. A photo: sealed in the store, plaintext through the get path ─────────
console.log("\n— photo");
await putDiaryMedia({ id: "dm-photo", kind: "photo", dataUrl: PHOTO, preview: PREVIEW, storedAt: stamp });
const row = rawMedia().get("dm-photo");
ok("stored record is sealed", !!row?.sealed && row.sealed.v === 1, row);
ok("no plaintext DataURL / preview field in the store", row.dataUrl === undefined && row.preview === undefined);
ok("neither the photo nor its preview appear anywhere in the stored record",
  !flat(row).includes(SECRET) && !flat(row).includes("UFJFVklFVy1TRUNSRVQ"));
ok("index fields stay readable (id/kind/storedAt)", row.id === "dm-photo" && row.kind === "photo" && row.storedAt === stamp);
const back = await getDiaryMedia("dm-photo");
ok("getDiaryMedia returns the plaintext", back?.dataUrl === PHOTO && back?.preview === PREVIEW && back?.kind === "photo", back);
const view = await getDiaryMediaView("dm-photo");
ok("display view gets the plaintext", view?.full === PHOTO && view?.preview === PREVIEW);

// ── 2. The indexes work without opening ─────────────────────────────────────
console.log("\n— indexes");
await putDiaryMedia({ id: "dm-voice", kind: "voice", dataUrl: VOICE, storedAt: stamp });
ok("voice note sealed too", !!rawMedia().get("dm-voice")?.sealed && !flat(rawMedia().get("dm-voice")).includes("U1RJTU1FLVNFQ1JFVA"));
const meta = await listDiaryMediaMeta();
ok("listDiaryMediaMeta lists id + storedAt", meta.length === 2 && meta.every((m) => m.storedAt === stamp));
const photos = await listDiaryPhotoIds();
ok("listDiaryPhotoIds finds only the photo", photos.size === 1 && photos.has("dm-photo"));

// ── 3. Cloud backup: plaintext out, sealed in ───────────────────────────────
console.log("\n— cloud binary source");
const src = diaryBinarySource();
const out = await src.read("dm-photo");
ok("backup reads the opened DataURL, not the sealed record", (await out?.text()) === PHOTO);
await src.write({ id: "dm-restored", updatedAt: stamp }, new Blob([VOICE]));
const restoredRow = rawMedia().get("dm-restored");
ok("a restored medium lands sealed", !!restoredRow?.sealed && restoredRow.dataUrl === undefined && restoredRow.kind === "voice");
ok("… and opens to what came from the cloud", (await getDiaryMedia("dm-restored"))?.dataUrl === VOICE);

// ── 4. Legacy plaintext record: still reads, re-sealed on first read ────────
console.log("\n— legacy record");
rawMedia().set("dm-old", { id: "dm-old", kind: "photo", dataUrl: PHOTO, storedAt: stamp });
const old = await getDiaryMedia("dm-old");
ok("legacy plaintext record still reads", old?.dataUrl === PHOTO);
await settle();
const resealed = rawMedia().get("dm-old");
ok("… and is re-sealed in the store", !!resealed?.sealed && resealed.dataUrl === undefined && !flat(resealed).includes(SECRET));
ok("… and still opens to the same bytes", (await getDiaryMedia("dm-old"))?.dataUrl === PHOTO);

// ── 5. A sealed record moved under another id does not open ─────────────────
console.log("\n— moved record");
rawMedia().set("dm-moved", { ...structuredClone(rawMedia().get("dm-photo")), id: "dm-moved" });
ok("sealed record under another id reads as „not here\"", (await getDiaryMedia("dm-moved")) === null);

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
