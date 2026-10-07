// 2943dl — a first group message that never arrived at one member.
//
// Seen on dev (3 of 3 runs): A creates a group with B and C and writes at
// once; C shows the message, B only after a reload. Two causes, both on the
// real P2PManager:
//
//   1. THE LINE CLOSED UNDER A FRESH SEND. A's channel took the bytes, then B's
//      page went away. On the reconnect A asked first (1816), B said „missing",
//      and the resend was still held back as „receipt on its way" by both
//      throttles (packet mark, door spacing) — then nothing triggered a flush
//      until the next reconnect. Now a closing channel forgets the sends of
//      the last plain throttle in its room, and only there:
//        1a  after the close the fresh send of this room is due again (both
//            throttles);
//        1b  another room's fresh send stays held;
//        1c  an older send of this room keeps its let-up (2042);
//        1d  the close of a REPLACED channel (2912w) forgets nothing — the
//            sends since went into the new channel.
//
//   2. THE RECEIPT OF A STRANGER CO-MEMBER WAS DROPPED. Since 2943bv strangers
//      are off by default, and the filter for a co-member who is no contact
//      let only the group packets through — not the `msg_ack` that is their
//      receipt, so B's group sends to C kept the clock for good:
//        2a  a `msg_ack` from the vouched co-member reaches the receipts;
//        2b  so do `pkt_ack` and the ask answer `delivery_have`;
//        2c  a plain 1:1 `msg` from them is still dropped;
//        2d  without a vouching group the `msg_ack` is dropped as before.
//
// Runs as:  npx tsx tests/group-line-close-resend.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { markPacketSent, packetKey, wasRecentlySent } = await import("../src/app/lib/contact-delivery.ts");
const { noteDoorSend, resendNotDue } = await import("../src/app/lib/resend-spacing.ts");
const { IDENTITY_STORAGE_KEY } = await import("../src/app/auth/identity.ts");
const G = await import("../src/app/lib/menschen-group-members.ts");
const { setUnknownPolicy } = await import("../src/app/lib/menschen-unknown.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`ok: ${msg}`); else { failed++; console.error(`FAIL: ${msg}`); } };

const ME = "aaaa00000000me";
const X = "zzzz0000stranger";
const ROOM = `${ME}:${X}`;
const OTHER = `${ME}:bbbb0000other`;

const m = new P2PManager();
m.setStatus = () => {};
m.scheduleRenegotiate = () => {};
m.sendIdHandshake = async () => {};
m.cancelRenegotiate = () => {};

function bound(roomId) {
  const ch = {};
  const c = { roomId, sessionKey: {}, signalSession: null, destroyed: false, status: "connected" };
  m.bindChannel(c, ch);
  return { c, ch };
}

// ── 1. the line closes under a fresh send ───────────────────────────────────
{
  const realNow = Date.now;
  const now = realNow();
  const fresh = packetKey(ROOM, "msg", "g-fresh");
  const elsewhere = packetKey(OTHER, "msg", "g-other");
  const old = packetKey(ROOM, "msg", "g-old");
  markPacketSent(fresh);
  markPacketSent(elsewhere);
  Date.now = () => now - 20_000;
  markPacketSent(old);
  Date.now = realNow;
  noteDoorSend("group-message", ROOM, "g-fresh", now);
  noteDoorSend("group-message", OTHER, "g-other", now);
  noteDoorSend("group-message", ROOM, "g-old", now - 20_000);
  ok(wasRecentlySent(fresh) && resendNotDue("group-message", ROOM, "g-fresh", 0),
    "stage: the fresh send is held by both throttles before the close");

  // 1d first: a REPLACED channel closes — nothing is forgotten.
  const replaced = bound(ROOM);
  replaced.c.channel = {};
  replaced.ch.onclose();
  ok(wasRecentlySent(fresh) && resendNotDue("group-message", ROOM, "g-fresh", 0),
    "1d the close of a replaced channel forgets nothing");

  const { ch } = bound(ROOM);
  ch.onclose();
  ok(!wasRecentlySent(fresh), "1a after the close the fresh send is due again (packet mark)");
  ok(!resendNotDue("group-message", ROOM, "g-fresh", 0), "1a … and at the resend door");
  ok(wasRecentlySent(elsewhere) && resendNotDue("group-message", OTHER, "g-other", 0),
    "1b another room's fresh send stays held");
  ok(wasRecentlySent(old, 1) && resendNotDue("group-message", ROOM, "g-old", 1),
    "1c an older send of this room keeps its let-up (2042)");
}

// ── 2. the receipt of a stranger co-member ──────────────────────────────────
store.set(IDENTITY_STORAGE_KEY, JSON.stringify({ deviceId: ME, displayName: "Me" }));
setUnknownPolicy("block");
G.saveGroupMeta({ id: "grp-1", name: "G", createdAt: new Date().toISOString() });
G.saveGroupMembers("grp-1", [
  { deviceId: ME, displayName: "Me", role: "owner" },
  { deviceId: X, displayName: "X", role: "member" },
]);

const taken = [];
m.takeReceipts = async (roomId, msgIds, pktIds, via) => { taken.push({ roomId, msgIds, pktIds, via }); };
const plain = [];
m.messageCb = (roomId, msg) => { plain.push(msg); return Promise.resolve({ filed: "stored" }); };

async function receive(t, text) {
  const { c, ch } = bound(ROOM);
  m.decryptForConn = async () => ({ text, innerMsg: { t } });
  ch.onmessage({ data: "cipher" });
  await (c.rxChain ?? Promise.resolve());
  await new Promise((r) => setTimeout(r, 20));
}

await receive("msg_ack", JSON.stringify(["g-1"]));
ok(taken.some((r) => r.msgIds?.includes("g-1")), "2a a msg_ack from the vouched co-member reaches the receipts");

await receive("pkt_ack", JSON.stringify(["ob-1"]));
ok(taken.some((r) => r.pktIds?.includes("ob-1")), "2b a pkt_ack from them reaches the receipts");

const { beginHaveAsk } = await import("../src/app/lib/contact-delivery.ts");
taken.length = 0;
const { pid } = beginHaveAsk(ROOM, [{ k: "msg", id: "g-3" }]);
await receive("delivery_have", JSON.stringify({ _t: "delivery_have", pid, have: ["g-3"] }));
ok(taken.some((r) => r.msgIds?.includes("g-3") && r.via === "ask"), "2b the answer to my ask (delivery_have) clears what they have");

await receive("msg", JSON.stringify({ _t: "msg", id: "p-1", text: "hi" }));
ok(plain.length === 0, "2c a plain 1:1 msg from them is still dropped");

G.saveGroupMembers("grp-1", [{ deviceId: ME, displayName: "Me", role: "owner" }]);
taken.length = 0;
await receive("msg_ack", JSON.stringify(["g-2"]));
ok(taken.length === 0, "2d without a vouching group their msg_ack is dropped as before");

console.log(failed ? `\n${failed} failed` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);
