// Smoke-Test für den Anhang-Transport (src/app/lib/group-attachments.ts, 11.20).
//
// Abgesichert (die node-testbare Hälfte — kein IndexedDB, kein WebRTC):
//   • newAttachmentId: Format + Eindeutigkeit.
//   • Pending-Outbox: add/dedupe (ans Ende)/remove/leer, je Leitung.
//   • announceAttachment: feuert das Fanout-Event mit vollständigem Detail.
// (IndexedDB-Blob-Roundtrip + chunked Reassembly brauchen Browser/2 Geräte und
//  werden — wie alle P2P-Stränge — vom Tester geprüft.)
//
// Läuft als:  npx tsx tests/group-attachments.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const {
  newAttachmentId,
  loadAttachmentPending,
  addAttachmentPending,
  removeAttachmentPending,
  announceAttachment,
} = await import("../src/app/lib/group-attachments.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const id1 = newAttachmentId();
const id2 = newAttachmentId();
ok(id1.startsWith("att-") && id1.length > 10, "id-Format att-…");
ok(id1 !== id2, "ids eindeutig");

const room = "me:peer";
ok(loadAttachmentPending(room).length === 0, "Pending leer");
addAttachmentPending(room, "att-a");
addAttachmentPending(room, "att-b");
ok(loadAttachmentPending(room).length === 2, "2 Pending");
addAttachmentPending(room, "att-a");
ok(loadAttachmentPending(room).length === 2, "dedupe: keine Dublette");
ok(loadAttachmentPending(room)[1] === "att-a", "dedupe: ans Ende geschoben");
removeAttachmentPending(room, "att-a");
ok(loadAttachmentPending(room).length === 1 && loadAttachmentPending(room)[0] === "att-b", "remove");
removeAttachmentPending(room, "att-b");
ok(loadAttachmentPending(room).length === 0, "leer nach remove");

let fired = null;
addEventListener("aregoland-send-attachment", (e) => { fired = e.detail; });
announceAttachment("att-x", { dataUrl: "data:image/jpeg;base64,AAAA", mime: "image/jpeg", groupId: "g1" }, ["dev2", "dev3"]);
ok(fired && fired.attachmentId === "att-x", "announce: attachmentId");
ok(fired && fired.groupId === "g1" && fired.mime === "image/jpeg", "announce: groupId + mime");
ok(fired && Array.isArray(fired.recipientDeviceIds) && fired.recipientDeviceIds.length === 2, "announce: Empfänger");
ok(fired && fired.dataUrl.startsWith("data:image/jpeg"), "announce: dataUrl reist mit");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
