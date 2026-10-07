// 2943 (I, from Audit-2912) — chat media and the outgoing file queue at rest.
//
// The bytes of a photo, voice note or attachment must not lie in IndexedDB as
// plaintext. They are sealed with ONE device-local AES-GCM key that is
// generated non-extractable and kept in IndexedDB (`media-at-rest.ts`). Every
// reader (display, send, backup, export) goes through `getChatMedia` and gets
// plaintext; legacy plaintext records keep working and are re-sealed lazily.
//
// Run:  npx tsx tests/chat-media-at-rest.smoke.mjs

let failed = 0;
const ok = (label, cond, extra) => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || extra === undefined ? "" : `  (${JSON.stringify(extra)})`));
  if (!cond) failed++;
};
const settle = () => new Promise((r) => setTimeout(r, 20));

// ── Browser stand-ins ───────────────────────────────────────────────────────
// localStorage: a plain map with the Storage methods the code uses.
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: (k) => { ls.delete(k); },
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};

// IndexedDB: several databases, stores with keyPath or out-of-line keys,
// values stored by structured clone (as the real thing does — that is what
// keeps a CryptoKey non-extractable), and a transaction that completes only
// after all of its requests (also ones issued from inside `onsuccess`).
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
    const rangeHits = (range) => [...def.rows.values()]
      .filter((v) => v.origin !== undefined && v.origin === range.lower[0]);
    const cursor = (hits, mk) => {
      const r = {};
      let i = 0;
      tx._pending++;
      const step = () => queueMicrotask(() => {
        if (i >= hits.length) { r.result = null; r.onsuccess?.(); tx._pending--; return; }
        r.result = { ...mk(hits[i++]), continue: step };
        r.onsuccess?.();
      });
      step();
      return r;
    };
    return {
      put: (v, k) => req(() => { def.rows.set(keyOf(v, k), structuredClone(v)); return keyOf(v, k); }),
      get: (k) => req(() => (def.rows.has(k) ? structuredClone(def.rows.get(k)) : undefined)),
      getKey: (k) => req(() => (def.rows.has(k) ? k : undefined)),
      getAllKeys: () => req(() => [...def.rows.keys()]),
      delete: (k) => req(() => { def.rows.delete(k); }),
      indexNames: { contains: () => def.indexed },
      createIndex: () => { def.indexed = true; },
      index: () => ({
        openKeyCursor: (range) => cursor(rangeHits(range), (v) => ({ key: [v.origin, v.kind, v.storedAt], primaryKey: v.id })),
        openCursor: (range) => cursor(rangeHits(range), (v) => ({ value: structuredClone(v) })),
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
          stores.set(s, { keyPath: opts?.keyPath, rows: new Map(), indexed: false });
          return makeStore(stores.get(s))({ _pending: 0 });
        },
        transaction: (names) => {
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
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

const media = await import("../src/app/lib/chat-media.ts");
const pending = await import("../src/app/lib/pending-file-store.ts");
const { getChatMedia, putChatMedia, sumChatMediaBytes, chatMediaBinarySource, getChatMediaBlob } = media;

const rawMedia = () => dbs.get("aregoland-chat-media").get("media").rows;
const rawKeys = () => dbs.get("aregoland-at-rest-key").get("keys").rows;
const SECRET = "U0VDUkVULVBIT1RPLUJZVEVT"; // base64 marker that must never lie in the store
const dataUrl = `data:image/jpeg;base64,${SECRET}`;
const stamp = "2026-10-05T00:00:00.000Z";

// ── 1. A small medium: sealed in the store, plaintext through the get path ──
console.log("\n— small medium (DataURL)");
await putChatMedia({ id: "cm-small", kind: "photo", origin: "direct", dataUrl, preview: "data:image/jpeg;base64,PREV", storedAt: stamp });
const row = rawMedia().get("cm-small");
ok("stored record is sealed", !!row?.sealed && row.sealed.v === 1);
ok("no plaintext DataURL / preview / MIME field in the store", row.dataUrl === undefined && row.preview === undefined && row.mime === undefined);
ok("the payload bytes do not appear anywhere in the stored record",
  !Buffer.from(new Uint8Array(row.sealed.head.data)).toString("latin1").includes(SECRET)
  && !JSON.stringify(row, (_k, v) => (v instanceof ArrayBuffer ? Buffer.from(v).toString("latin1") : v)).includes(SECRET));
ok("index fields stay readable (origin/kind/storedAt)", row.origin === "direct" && row.kind === "photo" && row.storedAt === stamp);
const back = await getChatMedia("cm-small");
ok("getChatMedia returns the plaintext", back?.dataUrl === dataUrl && back?.preview === "data:image/jpeg;base64,PREV", back);

// ── 2. The key: one, non-extractable, stored in IndexedDB ───────────────────
console.log("\n— the at-rest key");
const keyRow = rawKeys().get("media-v1");
ok("key stored in its own database", !!keyRow?.key);
ok("key is non-extractable", keyRow.key.extractable === false);
let exported = true;
try { await crypto.subtle.exportKey("raw", keyRow.key); } catch { exported = false; }
ok("exportKey on the stored key fails", exported === false);
ok("exactly one key record", rawKeys().size === 1);

// ── 3. A large medium: raw bytes sealed segment by segment ──────────────────
console.log("\n— large medium (Blob, several segments)");
const big = new Uint8Array(9 * 1024 * 1024 + 123);
for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
await putChatMedia({ id: "cm-big", kind: "file", origin: "space", dataUrl: "", blob: new Blob([big]), mime: "application/zip", storedAt: stamp });
const bigRow = rawMedia().get("cm-big");
ok("no plaintext blob in the store", bigRow.blob === undefined && bigRow.sealed?.blob instanceof Blob);
const sealedBytes = new Uint8Array(await bigRow.sealed.blob.arrayBuffer());
ok("sealed blob = 3 segments × (iv + tag) larger", sealedBytes.length === big.length + 3 * 28, sealedBytes.length - big.length);
ok("sealed bytes differ from the plaintext", Buffer.compare(Buffer.from(sealedBytes.subarray(12, 1012)), Buffer.from(big.subarray(0, 1000))) !== 0);
const bigBack = await getChatMediaBlob("cm-big");
const bigBackBytes = new Uint8Array(await bigBack.arrayBuffer());
ok("getChatMediaBlob returns the exact plaintext bytes", bigBackBytes.length === big.length && Buffer.compare(Buffer.from(bigBackBytes), Buffer.from(big)) === 0);
ok("MIME survives", (await getChatMedia("cm-big"))?.mime === "application/zip");

// ── 4. Backup source and storage meter see plaintext / plaintext sizes ──────
console.log("\n— backup and storage meter");
const src = chatMediaBinarySource("direct");
const listed = await src.list();
ok("list() still lists the medium (key cursor, no opening)", listed.some((m) => m.id === "cm-small" && m.kind === "photo"));
const readBlob = await src.read("cm-small");
ok("read() hands the backup the plaintext DataURL", (await readBlob.text()) === dataUrl);
ok("sumChatMediaBytes counts plaintext size without opening", (await sumChatMediaBytes("direct")) === new Blob([dataUrl]).size);
ok("sumChatMediaBytes for the large medium", (await sumChatMediaBytes("space")) === big.length);
// Restore path: the engine writes plaintext; it lands sealed.
await src.write({ id: "cm-restored", updatedAt: stamp, kind: "photo" }, new Blob([dataUrl]));
ok("a restored medium is stored sealed", !!rawMedia().get("cm-restored")?.sealed && rawMedia().get("cm-restored").dataUrl === undefined);
ok("… and reads back as plaintext", (await getChatMedia("cm-restored"))?.dataUrl === dataUrl);

// ── 5. Legacy plaintext records: readable, re-sealed lazily ─────────────────
console.log("\n— legacy plaintext record");
rawMedia().set("cm-legacy", { id: "cm-legacy", kind: "voice", origin: "direct", dataUrl: "data:audio/webm;base64,TEVHQUNZ", storedAt: stamp });
const legacy = await getChatMedia("cm-legacy");
ok("legacy record reads as before", legacy?.dataUrl === "data:audio/webm;base64,TEVHQUNZ");
await settle();
const resealed = rawMedia().get("cm-legacy");
ok("legacy record re-written sealed after the read", !!resealed?.sealed && resealed.dataUrl === undefined);
ok("… and still reads the same", (await getChatMedia("cm-legacy"))?.dataUrl === "data:audio/webm;base64,TEVHQUNZ");

// Compare-and-swap: a newer write between read and re-seal wins.
rawMedia().set("cm-race", { id: "cm-race", kind: "photo", origin: "direct", dataUrl: "data:image/png;base64,T0xE", storedAt: stamp });
await getChatMedia("cm-race"); // schedules the re-seal of OLD
rawMedia().set("cm-race", { id: "cm-race", kind: "photo", origin: "direct", dataUrl: "", preview: "data:image/jpeg;base64,TkVX", storedAt: stamp });
await settle();
const raced = rawMedia().get("cm-race");
ok("re-seal never writes old content over a newer record", raced.dataUrl === "" && raced.preview === "data:image/jpeg;base64,TkVX" && !raced.sealed, raced);

// Legacy large medium (plaintext Blob).
rawMedia().set("cm-legacy-big", { id: "cm-legacy-big", kind: "file", origin: "space", dataUrl: "", blob: new Blob([big.subarray(0, 5000)]), mime: "application/pdf", storedAt: stamp });
const lb = await getChatMediaBlob("cm-legacy-big");
ok("legacy blob record reads as before", lb?.size === 5000);
await settle();
ok("legacy blob record re-sealed", !!rawMedia().get("cm-legacy-big")?.sealed?.blob && rawMedia().get("cm-legacy-big").blob === undefined);

// ── 6. Tampering: moved / cut records do not open ───────────────────────────
console.log("\n— tampering");
rawMedia().set("cm-moved", { ...structuredClone(rawMedia().get("cm-small")), id: "cm-moved" });
ok("a sealed record copied under another id does not open (reads as absent)", (await getChatMedia("cm-moved")) === null);
ok("isChatMediaAbsent says absent → retrieval fetches it again", await media.isChatMediaAbsent("cm-moved"));
// The cloud restore compares versions: a record that does not open must not
// count as "present at the backup's version", or the restore never refetches it.
{
  const relisted = await src.list();
  const movedItem = relisted.find((m) => m.id === "cm-moved");
  const smallItem = relisted.find((m) => m.id === "cm-small");
  ok("an unopenable record stays listed (its backup is not cleared as deleted)", !!movedItem);
  ok("… with a version older than any backup → restore refetches it",
    !!movedItem && Date.parse(movedItem.updatedAt) < Date.parse(stamp), movedItem);
  ok("an openable record keeps its real version", smallItem?.updatedAt === stamp, smallItem);
  ok("backup read() of the unopenable record gives no bytes", (await src.read("cm-moved")) === null);
  await src.write({ id: "cm-moved", updatedAt: stamp, kind: "photo" }, new Blob([dataUrl]));
  ok("after the restore wrote it, it opens again", (await getChatMedia("cm-moved"))?.dataUrl === dataUrl);
  ok("… and lists with its real version", (await src.list()).find((m) => m.id === "cm-moved")?.updatedAt === stamp);
}
const cut = structuredClone(rawMedia().get("cm-big"));
cut.sealed.blob = cut.sealed.blob.slice(0, 12 + 4 * 1024 * 1024 + 16); // only the first segment left
const original = rawMedia().get("cm-big");
// The opened-blob cache is per id: a delete drops it, then lay the cut record.
await media.deleteChatMedia(["cm-big"]);
rawMedia().set("cm-big", cut);
ok("a truncated sealed blob does not open", (await getChatMedia("cm-big")) === null);
rawMedia().set("cm-big", original);

// ── 7. The outgoing file queue ──────────────────────────────────────────────
console.log("\n— pending-file-store");
await pending.idbPutFiles("room-1", [
  { msgId: "m1", fileData: SECRET, fileName: "a.jpg", fileMime: "image/jpeg" },
  { msgId: "m2", mediaId: "cm-big", fileName: "b.zip", fileMime: "application/zip" },
]);
const prow = dbs.get("aregoland-pending-files").get("files").rows.get("room-1");
ok("queued fileData is sealed, not plaintext", prow[0].fileData === undefined && !!prow[0].fileDataSealed);
ok("entries without bytes stay as they are", prow[1].mediaId === "cm-big" && !prow[1].fileDataSealed);
const pback = await pending.idbGetFiles("room-1");
ok("idbGetFiles returns plaintext fileData", pback[0].fileData === SECRET && pback[0].fileDataSealed === undefined && pback[1].mediaId === "cm-big");
dbs.get("aregoland-pending-files").get("files").rows.set("room-2", [{ msgId: "m3", fileData: "TEVHQUNZ", fileName: "c", fileMime: "text/plain" }]);
ok("legacy plaintext queue entry still reads", (await pending.idbGetFiles("room-2"))[0]?.fileData === "TEVHQUNZ");
await pending.idbPutFiles("room-2", await pending.idbGetFiles("room-2"));
ok("… and is sealed on the next write", !!dbs.get("aregoland-pending-files").get("files").rows.get("room-2")[0].fileDataSealed);
// Moving a sealed entry to another room must not open its bytes there.
dbs.get("aregoland-pending-files").get("files").rows.set("room-3", structuredClone(prow));
const moved = await pending.idbGetFiles("room-3");
ok("sealed entry moved to another room loses its bytes instead of opening", moved[0].fileData === undefined && moved[0].msgId === "m1");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
