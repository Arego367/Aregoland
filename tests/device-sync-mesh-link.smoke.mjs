// Smoke 2943 (step J) — device-sync mesh: link state after a line drop and the
// chunk reassembly guards.
//
//   1) MED 1: a 'relay' link falls to 'offline' when the shared line drops, so
//      the next meeting fires onPeerReachable again (outbox drain + snapshot).
//   2) MED 1: 'relay' without presence is not reachable (the initial-snapshot
//      ask budget is not burned on frames emitFrame drops).
//   3) LOW 4: a piece claiming another total for the same frame id is ignored.
//   3b) 3642at: a piece's index and count must be whole numbers.
//   4) LOW 4: an unfinished frame that got no piece for CHUNK_STALE_MS is
//      dropped (orphans after teardownPeer do not linger).
//
// DRIVEN, not read: the real methods are cut out of device-sync-mesh.ts and
// run on a stand-in `this` (no WebRTC, no line).
//
// Run: npx tsx tests/device-sync-mesh-link.smoke.mjs

import { cut, drive } from "./harness/source-reader.mjs";

const MESH = "src/app/lib/device-sync-mesh.ts";
let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { console.error(`  XX  ${label}`); failed++; }
};

const names = ["linkHandlers", "markRelay", "linkReachable", "receiveFrame", "onPeerPresent", "setPresent"];
const cuts = Object.fromEntries(names.map((n) => [n, cut(MESH, n)]));
ok(names.every((n) => !!cuts[n].node), `stage: ${names.join(", ")} are cut out`);

let clock = 1_000_000;
const RealDate = Date;
const scope = {
  CHUNK_SIZE: 48_000, MAX_CHUNKS: 4_000, MAX_INFLIGHT_FRAMES: 32, CHUNK_STALE_MS: 60_000,
  logDiag() {}, diagShortId: (s) => s,
  Date: { now: () => clock, parse: RealDate.parse },
};
const fn = Object.fromEntries(names.map((n) => [n, drive(cuts[n].text, scope, { name: MESH }).value]));

function mesh() {
  const reach = [];
  const frames = [];
  const self = {
    reach, frames,
    cb: { onPeerReachable: (id) => reach.push(id), onFrame: (d, id) => frames.push([d, id]) },
    teardownPeer(link) { link.chunkBuf = undefined; },
    clearRetry() {},
    attemptDirect(link) { this.markRelay(link); },
  };
  for (const n of names) self[n] = fn[n];
  return self;
}

// ── 1) relay → line drop → offline → next meeting reachable again ───────────
{
  const m = mesh();
  const link = { peerId: "AC-P", state: "relay", peerPresent: true, attempts: 5 };
  const h = m.linkHandlers(link);
  h.onLineDown();
  ok(link.state === "offline" && link.peerPresent === false, "MED 1: line drop puts a relay link on 'offline'");
  h.onJoined(2);
  ok(m.reach.length === 1 && m.reach[0] === "AC-P",
    "MED 1: the next meeting (joined) fires onPeerReachable again → outbox drain + snapshot repeat");
}

// ── 2) relay without presence is not reachable ──────────────────────────────
{
  const m = mesh();
  ok(m.linkReachable({ state: "relay", peerPresent: false }) === false, "MED 1: relay without presence is not reachable");
  ok(m.linkReachable({ state: "relay", peerPresent: true }) === true, "… relay with presence is (counter-probe)");
  ok(m.linkReachable({ state: "connected", peerPresent: false }) === true, "… a direct channel always is");
}

// ── 3) mismatching total for the same frame id ──────────────────────────────
const piece = (id, i, n, d) => JSON.stringify({ __dsc: id, i, n, d });
{
  const m = mesh();
  const link = { peerId: "AC-P" };
  m.receiveFrame(link, piece("f1", 0, 3, "a"));
  m.receiveFrame(link, piece("f1", 1, 2, "X")); // other total → not this frame
  ok(m.frames.length === 0, "LOW 4: a piece with another n does not finish the frame early");
  m.receiveFrame(link, piece("f1", 1, 3, "b"));
  m.receiveFrame(link, piece("f1", 2, 3, "c"));
  ok(m.frames.length === 1 && m.frames[0][0] === "abc", "… the honest pieces still assemble (counter-probe)");
}

// ── 3b) 3642at: index and count must be whole numbers ─────────────────────
{
  const m = mesh();
  const link = { peerId: "AC-P" };
  m.receiveFrame(link, piece("g1", 0, 2, "a"));
  m.receiveFrame(link, piece("g1", 0.5, 2, "X")); // not a whole piece number
  ok(m.frames.length === 0, "3642at: a fractional piece number does not finish a frame");
  let threw = false;
  try { m.receiveFrame(link, piece("g2", 0, 1.5, "a")); } catch { threw = true; }
  ok(!threw && m.frames.length === 0, "3642at: a fractional count is dropped, nothing throws");
  m.receiveFrame(link, piece("g1", 1, 2, "b"));
  ok(m.frames.length === 1 && m.frames[0][0] === "ab", "… the whole pieces still assemble (counter-probe)");
}

// ── 4) stale unfinished frames are swept ────────────────────────────────────
{
  const m = mesh();
  const link = { peerId: "AC-P" };
  m.receiveFrame(link, piece("old", 0, 2, "x"));
  ok(link.chunkBuf.has("old"), "stage: an unfinished frame is buffered");
  clock += 30_000;
  m.receiveFrame(link, piece("new", 0, 2, "y"));
  ok(link.chunkBuf.has("old"), "… still kept within CHUNK_STALE_MS (counter-probe)");
  clock += 61_000;
  m.receiveFrame(link, piece("newer", 0, 2, "z"));
  ok(!link.chunkBuf.has("old") && !link.chunkBuf.has("new"), "LOW 4: unfinished frames without a piece for CHUNK_STALE_MS are dropped");
  ok(link.chunkBuf.has("newer"), "… the fresh one stays");
}

// ── 5) MED 2: wake-ups spread over siblings, none starved ───────────────────
{
  const SYNC = "src/app/lib/device-sync.ts";
  const w = cut(SYNC, "wakeOwnDevices");
  ok(!!w.node, "stage: wakeOwnDevices is cut out of device-sync.ts");
  const sent = [];
  const timers = [];
  const wscope = {
    WAKE_THROTTLE_MS: 30_000, WAKE_BUDGET_PER_WINDOW: 30, WAKE_WINDOW_MS: 61_000,
    Date: { now: () => clock },
    getSigningKey: () => "sk",
    sendSyncWakeup: async (_me, _k, target) => { sent.push(target); },
    setTimeout: (f, ms) => { timers.push([f, ms]); return timers.length; },
  };
  const wake = drive(w.text, wscope, { name: SYNC }).value;
  const siblings = Array.from({ length: 6 }, (_, i) => `AC-S${i}`);
  const self = {
    stopped: false, identity: { deviceId: "AC-ME", publicKeyJwk: {} },
    knownDevices: new Set(["AC-ME", ...siblings]),
    wakeAtByTarget: new Map(), wakeSentAt: [], wakeTimer: null,
  };
  self.wakeOwnDevices = wake;
  for (let t = 0; t < 4; t++) { self.wakeOwnDevices(); clock += 15_000; } // a minute of triggers
  const per = Object.fromEntries(siblings.map((s) => [s, sent.filter((x) => x === s).length]));
  ok(siblings.every((s) => per[s] >= 1), `MED 2: every one of 6 siblings is woken within a minute (${JSON.stringify(per)})`);
  ok(siblings.every((s) => per[s] <= 2), "MED 2: no sibling more than twice a minute (server pair pot is 5)");
  ok(!sent.includes("AC-ME"), "… never the own device");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nAll device-sync mesh link checks green.");
