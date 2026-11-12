// 4352b — the waiting files travel: an order in the pot, never the bytes.
//
// What is proven here, and why exactly this:
//   1. A waiting file is an order of the travelling pot (family `file`) under
//      the TARGET device — a sister device finds it under ITS room.
//   2. The order carries the reference (mediaId, size, hash), never the bytes:
//      bare bytes are filed into the media store first.
//   3. On a sister device a missing medium is „not here yet", never „gone" —
//      otherwise the sister would end the trying of a file the phone still has.
//   4. A text receipt leaves the file order alone; the file receipt clears it.
//   5. The old IndexedDB queue moves once, counter and deadline along.
//   6. Circle files: queued-check, group move and own exit go through the pot.
//
// Run:  npx tsx tests/file-orders.smoke.mjs
import { webcrypto, createHash } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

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

const HANDY = "a1a1a1a1a1a1a1a1a1a1a1a1";
const TABLET = "a2a2a2a2a2a2a2a2a2a2a2a2";
const ZIEL = "bbbbbbbbbbbbbbbbbbbbbbbb";
const alsGeraet = (id) => localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: id, keyType: "jwk" }));

alsGeraet(HANDY);
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const q = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");
const media = await import("../src/app/lib/chat-media.ts");
const pending = await import("../src/app/lib/pending-file-store.ts");
q.initDeliveryQueueSync();

const raumHandy = [HANDY, ZIEL].sort().join(":");
const raumTablet = [TABLET, ZIEL].sort().join(":");
const bytes = Buffer.from("Datei-Inhalt 4352b — klein, aber echt");
const b64 = bytes.toString("base64");
const sha = createHash("sha256").update(bytes).digest("hex");

// ── 1+2) Bare bytes: filed into the media store, the order names them ───────
ok(await chats.savePendingFile(raumHandy, { msgId: "f-1", fileData: b64, fileName: "a.txt", fileMime: "text/plain", sentAt: 1700000000000 }) === true,
   "1a: the phone parks a file that came with bare bytes");
let o = q.loadOrders(ZIEL).find((x) => x.receipt === "f-1");
ok(o && o.family === "file" && o.kind === "file", "1b: it is an order of the pot, family `file`, row `file`");
ok(o && typeof o.order.mediaId === "string" && /^cm-[0-9a-f]{16}$/.test(o.order.mediaId), "2a: the order names a medium (mediaId)");
ok(o && o.order.fileData === undefined && !JSON.stringify(o).includes(b64), "2b: THE BYTES DO NOT TRAVEL — no fileData in the order");
ok(o && o.order.size === bytes.length, `2c: the order carries the size (${o?.order.size})`);
const blob = await media.getChatMediaBlob(o.order.mediaId);
ok(blob && Buffer.from(await blob.arrayBuffer()).equals(bytes), "2d: the bytes lie in the media store under that id");
await settle(80);
o = q.loadOrders(ZIEL).find((x) => x.receipt === "f-1");
ok(o?.order.hash === sha, "2e: the hash follows a moment later (sha256 of the bytes)");
ok(await chats.savePendingFile(raumHandy, { msgId: "f-1", fileData: b64, fileName: "a.txt", fileMime: "text/plain" }) === true
   && q.loadOrders(ZIEL).filter((x) => x.receipt === "f-1").length === 1, "2f: parking the same msgId again makes no double");
const amHandy = (await chats.loadPendingFiles(raumHandy)).find((f) => f.msgId === "f-1");
ok(amHandy?.parkedHere === true && amHandy.sentAt === 1700000000000 && amHandy.mediaId === o.order.mediaId, "2g: the phone reads it back as its own, with its send moment");

// ── 3) The sister device: missing bytes are not „gone" ──────────────────────
const fehlt = "cm-00000000000000aa";
ok(await chats.savePendingFile(raumHandy, { msgId: "f-2", mediaId: fehlt, fileName: "b.bin", fileMime: "application/octet-stream" }) === true,
   "3a: a file parked by reference (medium not in this store)");
const f2Handy = (await chats.loadPendingFiles(raumHandy)).find((f) => f.msgId === "f-2");
ok(await chats.pendingFileHasBytes(f2Handy) === false, "3b: ON THE PHONE THAT PARKED IT the missing medium means the bytes are gone");
alsGeraet(TABLET);
const amTablet = await chats.loadPendingFiles(raumTablet);
ok(amTablet.length === 2 && amTablet.every((f) => f.parkedHere === false), "3c: THE TABLET FINDS BOTH UNDER ITS OWN ROOM, as parked elsewhere");
ok(await chats.pendingFileHasBytes(amTablet.find((f) => f.msgId === "f-2")) === true, "3d: on the sister the same missing medium is „not here yet“, never „gone“");
const alle = await chats.loadAllPendingFiles();
ok(alle.length === 2 && alle.every((e) => e.roomId === raumTablet), "3e: every waiting file is listed under the tablet's own room");

// ── 4) Receipts: the text receipt leaves the file order alone ───────────────
ok(chats.savePendingMessage(raumTablet, "t-1", "Hallo") === true, "4a: a text waits beside the files");
const wegText = chats.removePendingMessages(raumTablet, ["t-1", "f-1"]);
ok(wegText.length === 1 && wegText[0].msgId === "t-1", "4b: the text receipt call clears the text …");
ok(q.loadOrders(ZIEL).some((x) => x.receipt === "f-1"), "4c: … and NOT the file order of the same call");
const wegDatei = await chats.removePendingFiles(raumTablet, ["f-1", "t-x"]);
ok(wegDatei.length === 1 && wegDatei[0].msgId === "f-1", "4d: the file receipt clears the file order (on the sister, for every device)");
ok(!q.loadOrders(ZIEL).some((x) => x.receipt === "f-1"), "4e: … it is gone from the pot");

// ── 5) Attempts, deadline, send again ───────────────────────────────────────
ok(await chats.bumpPendingFileAttempts(raumTablet, "f-2") === 1, "5a: an attempt counts account-wide");
await chats.endPendingFileTrying(raumTablet, "f-2", Date.now() - 1000);
let f2 = (await chats.loadPendingFiles(raumTablet)).find((f) => f.msgId === "f-2");
ok(typeof f2?.triesUntil === "number" && f2.triesUntil < Date.now(), "5b: ending the trying lowers its deadline, the order stays");
ok(await chats.resendPendingFile(raumTablet, "f-2") === true, "5c: send again reopens an ended file");
f2 = (await chats.loadPendingFiles(raumTablet)).find((f) => f.msgId === "f-2");
ok(f2.triesUntil > Date.now() && !f2.attempts, "5d: … new deadline, counter back to zero");
ok(await chats.resendPendingFile(raumTablet, "f-2") === false, "5e: a file still trying is not sent again");

// ── 6) Circle files ─────────────────────────────────────────────────────────
ok(await chats.savePendingFile(raumTablet, { msgId: "g-1", mediaId: fehlt, fileName: "c.jpg", fileMime: "image/jpeg", groupId: "group-alt" }) === true,
   "6a: a circle file is parked");
ok(q.loadOrders(ZIEL).find((x) => x.receipt === "g-1")?.kind === "group-file", "6b: … row `group-file`");
ok(await chats.isGroupFileQueued("group-alt", "g-1") === true && await chats.isGroupFileQueued("group-x", "g-1") === false, "6c: isGroupFileQueued reads the pot");
ok(await chats.moveGroupPendingFilesLocal("group-alt", "group-neu") === 1 && await chats.isGroupFileQueued("group-neu", "g-1"), "6d: a group move rewrites the circle file's group");
await chats.clearDirectPendingFiles(raumTablet);
ok(!q.loadOrders(ZIEL).some((x) => x.receipt === "f-2") && q.loadOrders(ZIEL).some((x) => x.receipt === "g-1"), "6e: clearing the pair room takes the direct file, the circle file stays");
await chats.removeGroupPendingLocal("group-neu");
ok(!q.loadOrders(ZIEL).some((x) => x.receipt === "g-1"), "6f: my own exit from the circle takes its waiting files");

// ── 7) The old IndexedDB queue moves once ───────────────────────────────────
alsGeraet(HANDY);
const until = Date.now() + 3600_000;
await pending.idbPutFiles(raumHandy, [
  { msgId: "alt-1", fileData: b64, fileName: "alt.txt", fileMime: "text/plain", attempts: 3, triesUntil: until, sentAt: 1690000000000 },
  { msgId: "alt-2", mediaId: fehlt, fileName: "alt.bin", fileMime: "application/octet-stream", groupId: "group-k" },
]);
ok(await chats.migrateLegacyFileQueue() === 2, "7a: both old entries move into the pot");
const a1 = q.loadOrders(ZIEL).find((x) => x.receipt === "alt-1");
ok(a1 && q.attemptsOf(a1) === 3, "7b: the counter moves along (no fresh attempts by a move)");
ok(a1 && a1.triesUntil === until, "7c: the deadline moves along");
ok(a1 && /^cm-/.test(a1.order.mediaId) && a1.order.fileData === undefined && a1.order.sentAt === 1690000000000, "7d: bare bytes got a medium; the order carries none");
ok(q.loadOrders(ZIEL).find((x) => x.receipt === "alt-2")?.kind === "group-file", "7e: the old circle file keeps its row");
ok((await pending.idbGetFiles(raumHandy)).length === 0, "7f: the old room is emptied");
ok(await chats.migrateLegacyFileQueue() === 0, "7g: a second start moves nothing");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
