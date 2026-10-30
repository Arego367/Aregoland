// 3642l — the own-device sync receipt comes back over the relay.
//
// THE FINDING (N1, card 0.133): the core CLI, paired as an own device of a web
// test account, sent `sync_change` records over the relay (`{_dsrelay}`). The
// web device applied every one, and no `_dsack2` receipt ever came back. The
// web device's own link to the CLI still stood on "connecting"/"offline" —
// it switches to the relay only on ITS OWN failed direct attempts — and
// `emitFrame` sends over the relay only from a link in "relay" with the peer
// present. So the receipt was dropped, and `sendAck` threw the answer of
// `sendTo` away, so nothing said so.
//
//  1. A relay frame from a peer puts our link on the relay with the peer
//     present, and an answer then goes out over the relay.
//  2. A link with an open direct channel is not pushed onto the relay by a
//     relay frame (the direct channel stays the line).
//  3. A receipt that cannot leave writes a diagnostics line instead of
//     vanishing; one that leaves writes none.
//
// DRIVEN, not read: the real methods are cut out of device-sync-mesh.ts and
// device-sync.ts and run on a stand-in `this` (no WebRTC, no line).
//
// Measured mutant (device-sync-mesh.ts): the relay frame no longer marks the
// link -> red (1).
//
// Run: npx tsx tests/device-sync-relay-receipt.smoke.mjs

import { cut, drive } from "./harness/source-reader.mjs";

const MESH = "src/app/lib/device-sync-mesh.ts";
let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { console.error(`  XX  ${label}`); failed++; }
};

const names = ["handleLinkSignal", "markRelay", "setPresent", "emitFrame", "receiveFrame", "linkReachable"];
const cuts = Object.fromEntries(names.map((n) => [n, cut(MESH, n)]));
ok(names.every((n) => !!cuts[n].node), `stage: ${names.join(", ")} are cut out`);
// 3996k: the pieces are held in the core's account card (part `sync`); it
// runs in this process on the web's own `Date.now`.
globalThis.window ??= globalThis;
const mem = new Map();
globalThis.localStorage ??= {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k), clear: () => mem.clear(), key: (i) => Array.from(mem.keys())[i] ?? null,
  get length() { return mem.size; },
};
globalThis.dispatchEvent ??= () => true;
const { queryCard, actCard, CoreCard } = await import("../src/app/lib/core/app-core.ts");
const syncAct = (a) => actCard(CoreCard.Account, { sync: a });
const syncAsk = (q) => queryCard(CoreCard.Account, { sync: q });
const scope = {
  CHUNK_SIZE: 48_000,
  logDiag() {}, diagShortId: (s) => s, Date,
  syncAct, syncAsk,
};
const fn = Object.fromEntries(names.map((n) => [n, drive(cuts[n].text, scope, { name: MESH }).value]));

function mesh() {
  const relayed = [];
  const frames = [];
  const self = {
    relayed, frames,
    cb: { onPeerReachable() {}, onFrame: (d, id) => frames.push([d, id]), onPresenceChange() {} },
    mux: { isRoomJoined: () => true, sendToRoom: (room, msg) => { relayed.push([room, msg]); return true; } },
    startWebRTC: async () => {}, flushPendingIce: async () => {}, addOrQueueIce: async () => {},
  };
  for (const n of names) self[n] = fn[n];
  return self;
}

// ── 1 ───────────────────────────────────────────────────────────────────────
{
  const m = mesh();
  const link = { peerId: "AC-CLI", roomId: "room-1", state: "connecting", peerPresent: false, channel: null };
  ok(m.emitFrame(link, "ack-before") === false, "stage: before the relay frame an answer has no way out (the finding)");
  await m.handleLinkSignal(link, { _dsrelay: '{"_ds":1}' });
  ok(m.frames.length === 1 && m.frames[0][1] === "AC-CLI", "1 the relayed frame is handed to device-sync");
  ok(link.state === "relay" && link.peerPresent === true, "1 our link is on the relay with the peer present");
  ok(m.emitFrame(link, '{"_dsack2":1}') === true && m.relayed.at(-1)?.[1]?._dsrelay === '{"_dsack2":1}',
    "1 the receipt goes back over the relay");
}

// ── 2 ───────────────────────────────────────────────────────────────────────
{
  const m = mesh();
  const sent = [];
  const channel = { readyState: "open", send: (f) => sent.push(f) };
  const link = { peerId: "AC-W", roomId: "room-2", state: "connected", peerPresent: true, channel };
  await m.handleLinkSignal(link, { _dsrelay: '{"_ds":2}' });
  ok(link.state === "connected", "2 an open direct channel is not pushed onto the relay");
  ok(m.emitFrame(link, "x") === true && sent.length === 1 && m.relayed.length === 0, "2 answers keep going over the direct channel");
}

// ── 3 ───────────────────────────────────────────────────────────────────────
{
  const SYNC = "src/app/lib/device-sync.ts";
  const c = cut(SYNC, "sendAck");
  ok(!!c.node, "stage: sendAck is cut out of device-sync.ts");
  const lines = [];
  const send = drive(c.text, {
    logDiag: (area, what, detail) => lines.push([area, what, detail]),
    diagShortId: (s) => s,
    // 3996e: the core seals the receipt (part `sync`, query `ack`).
    drawIv: () => "000102030405060708090a0b",
    syncAsk: () => '{"_dsack2":1,"sender":"AC-ME","iv":"iv","ciphertext":"ct"}',
  }, { name: SYNC }).value;
  const self = (lineUp) => ({ ownDeviceId: "AC-ME", hasKey: true, mesh: { sendTo: () => lineUp }, sendAck: send });
  self(false).sendAck("ob-1", "AC-P", false);
  await self(false).sendAck("ob-2", "AC-P", true);
  await new Promise((r) => setTimeout(r, 0));
  ok(lines.filter(([, w]) => w === "receipt not sent").length === 2, "3 a receipt that cannot leave is written to diagnostics (clear and sealed)");
  lines.length = 0;
  await self(true).sendAck("ob-3", "AC-P", true);
  await new Promise((r) => setTimeout(r, 0));
  ok(lines.length === 0, "3 a receipt that leaves writes nothing (counter-probe)");
  const noKey = { ownDeviceId: "AC-ME", hasKey: false, mesh: { sendTo: () => true }, sendAck: send };
  noKey.sendAck("ob-4", "AC-P", true);
  ok(lines.some(([, w, d]) => w === "receipt not sent" && /no sync key/.test(d)), "3 a receipt without the sync key says so");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nAll relay receipt checks green.");
