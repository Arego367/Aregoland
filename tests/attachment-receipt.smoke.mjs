// 2950q — a circle attachment counts as delivered only once its bytes lie in
// the member's store.
//
// Before: the sender cleared its queue entry as soon as the line took the
// bytes, and the receiver dropped a failed store write (storage full) without
// a word — the sender took the attachment as delivered, the member never had
// it. Measured here:
//   A. The head carries the receipt id (`_ob`) through the wire guard; a
//      malformed one is dropped, not the attachment.
//   B. The receive verdict hangs on the store: written (or already there) →
//      `yes`; store full → `not-yet`, so no receipt goes out.
//   C. The real P2PManager receive path: the last chunk hands the attachment to
//      the handler, and a receipt goes out only on a `yes` and only for the id
//      of its head.
//   D. The sender's queue: an entry towards a member that acknowledges stays
//      after the send and is counted, its receipt clears it; towards a member
//      that does not, the send clears it; an entry from before 2950q (bare id)
//      still loads.
//   E. 3404g: a stranger's packet dropped under „Blockieren" is acknowledged
//      (never filed) by its delivery id — chat id, file chunkId, door `_ob` —
//      and nothing else of it goes anywhere.
//
// Runs as:  npx tsx tests/attachment-receipt.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

// A store that can run full: the write is dropped and the transaction aborts,
// the way a quota error reaches `putReceivedAttachment`.
const rows = new Map();
let storeFull = false;
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        transaction: () => {
          const tx = {};
          const full = storeFull;
          tx.objectStore = () => ({
            getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
            add: (v, k) => { if (!full) rows.set(k, v); return {}; },
            put: (v, k) => { if (!full) rows.set(k, v); return {}; },
          });
          setTimeout(() => (full ? tx.onabort?.() : tx.oncomplete?.()), 0);
          return tx;
        },
      };
      req.onsuccess?.();
    });
    return req;
  },
};

// 4006: the queue of every line lives in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { parseAttachmentStart } = await import("../src/app/lib/day-wire-guard.ts");
const att = await import("../src/app/lib/group-attachments.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { FILED, notYetFiled } = await import("../src/app/lib/receipt-verdict.ts");
const { flushReceiptQueue, receiptOf } = await import("../src/app/lib/circle-receipts.ts");
const kreis = await import("../src/app/lib/circle-receipt-queues.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 5));

const ATT = "att-" + "0123456789abcdef0123";
const ATT2 = "att-" + "fedcba9876543210fedc";
const head = { _t: "attachment_start", attachmentId: ATT, senderDeviceId: "b", mime: "image/png", groupId: "g", totalChunks: 2 };

// ── A. the head keeps its receipt id ───────────────────────────────────────
ok(parseAttachmentStart({ ...head, _ob: "ob-x1" })?.ob === "ob-x1", "A the receipt id passes the wire guard");
{
  const h = parseAttachmentStart({ ...head, _ob: 42 });
  ok(!!h && h.ob === undefined, "A a malformed receipt id is dropped, the attachment is not");
}

// ── B. the verdict hangs on the store ──────────────────────────────────────
{
  const blob = { dataUrl: "data:image/png;base64,AAAA", mime: "image/png", groupId: "g" };
  storeFull = true;
  const full = await att.fileReceivedAttachment(ATT, blob);
  ok(full.filed === "not-yet" && !rows.has(ATT), `B store full → not-yet, nothing stored (${full.filed})`);
  storeFull = false;
  const filed = await att.fileReceivedAttachment(ATT, blob);
  ok(filed.filed === "yes" && rows.has(ATT), "B store writes → yes");
  const again = await att.fileReceivedAttachment(ATT, { ...blob, dataUrl: "data:image/png;base64,BBBB" });
  ok(again.filed === "yes" && rows.get(ATT).dataUrl === blob.dataUrl, "B already there → yes, and the bytes stay (first writer wins)");
}

// ── C. the receive path acknowledges only what lies ────────────────────────
{
  const m = new P2PManager();
  const c = { roomId: "a:b" };
  const issued = [];
  m.issueReceipt = (roomId, ids) => { issued.push([roomId, ...ids]); };
  m.onAttachmentAdmit(() => true);
  const deliver = async (id, ob, verdict) => {
    const h = { ...head, attachmentId: id, ...(ob ? { _ob: ob } : {}) };
    m.registerStartBuffer(c, "attachment_start", JSON.stringify(h));
    let handed = 0;
    m.onAttachment(() => { handed++; return verdict; });
    await m.absorbAttachmentChunk(c, JSON.stringify({ _t: "attachment_chunk", attachmentId: id, idx: 0, data: "data:image/png;" }));
    await m.absorbAttachmentChunk(c, JSON.stringify({ _t: "attachment_chunk", attachmentId: id, idx: 1, data: "base64,AAAA" }));
    await tick();
    return handed;
  };
  ok(await deliver(ATT, "ob-full", notYetFiled("full")) === 1 && issued.length === 0, "C store full → the handler ran, no receipt went out");
  ok(await deliver(ATT, "ob-ok", Promise.resolve(FILED)) === 1 && issued.length === 1 && issued[0][0] === "a:b" && issued[0][1] === "ob-ok",
    `C stored → exactly its receipt id goes out (${JSON.stringify(issued)})`);
  issued.length = 0;
  ok(await deliver(ATT2, null, FILED) === 1 && issued.length === 0, "C a head without an id (older sender) gets no receipt");
}

// ── D. the sender's queue waits for the receipt ────────────────────────────
{
  const room = "me:anna";
  ok(att.addAttachmentPending(room, { attachmentId: ATT, groupId: "g" }, "ob-d1"), "D parked with its receipt id");
  const sent = [];
  const run = (peerAcknowledges) => flushReceiptQueue({
    roomId: room, ops: kreis.attachmentReceipts, peerAcknowledges, items: att.loadAttachmentPending(room),
    send: async (item, ob) => { sent.push([item.attachmentId, ob]); return true; },
    clearOnSendOk: (item) => att.removeAttachmentPending(room, item.attachmentId),
  });
  await run(true);
  const left = att.loadAttachmentPending(room);
  ok(sent.length === 1 && sent[0][1] === "ob-d1" && left.length === 1 && receiptOf(left[0]).attempts === 1,
    `D towards a member that acknowledges: sent with its id, the entry stays and is counted (${JSON.stringify(left)})`);
  ok(kreis.removeCirclePendingByAckIds(room, ["ob-d1"]) === 1 && att.loadAttachmentPending(room).length === 0,
    "D its receipt clears it");

  att.addAttachmentPending(room, { attachmentId: ATT, groupId: "g" }, "ob-d2");
  sent.length = 0;
  await run(false);
  ok(sent.length === 1 && sent[0][1] === null && att.loadAttachmentPending(room).length === 0,
    "D towards a member that does not acknowledge: sent without an id, the send clears it");

  localStorage.setItem(att.ATTACHMENT_PENDING_PREFIX + room, JSON.stringify([ATT2]));
  const legacy = att.loadAttachmentPending(room);
  ok(legacy.length === 1 && legacy[0].attachmentId === ATT2 && !receiptOf(legacy[0]).ackId, "D an entry from before 2950q (bare id) still loads");
  att.removeAttachmentPending(room, ATT2);
  ok(att.loadAttachmentPending(room).length === 0, "D …and is removed by its id");
}

// ── E. a dropped stranger's packet is acknowledged, never filed (3404g) ────
{
  const m = new P2PManager();
  const issued = [];
  m.issueReceipt = (roomId, ids, via) => { issued.push([roomId, via, ...ids].join("|")); };
  m.acknowledgeDroppedStranger("a:b", JSON.stringify({ _t: "msg", id: "m-1", text: "hallo" }));
  m.acknowledgeDroppedStranger("a:b", JSON.stringify({ _t: "file", chunkId: "f-1", idx: 0 }));
  m.acknowledgeDroppedStranger("a:b", JSON.stringify({ _t: "calendar_invite", _ob: "ob-1" }));
  m.acknowledgeDroppedStranger("a:b", JSON.stringify({ _t: "id", bundle: "x" }));
  m.acknowledgeDroppedStranger("a:b", "kein json");
  m.acknowledgeDroppedStranger("group-room", JSON.stringify({ _t: "msg", id: "m-2" }));
  await new Promise((r) => setTimeout(r, 20));
  ok(issued.sort().join(",") === ["a:b|door-ack|ob-1", "a:b|message-ack|f-1", "a:b|message-ack|m-1"].join(","),
    "E chat id, file chunkId and door _ob are acknowledged; id frame, plain text and a non-pair room give none");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
