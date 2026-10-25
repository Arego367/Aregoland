// Task 2958 — an accepted call never rings again at the callee.
//
// Tester run (06.10.2026, two headless contexts): A calls, B accepts, both are
// in the call. Seconds later B showed the incoming screen again („Ablehnen" /
// „Videoanruf annehmen") while A still counted its timer; then both were gone.
//
// The cause in the code, reproduced here with fakes (no browser):
//   (1) When the callee's media connection ends on its own side ('failed',
//       reconnect grace over, connect watchdog), CallManager only cleaned up —
//       it told the caller nothing. The caller kept its call screen + timer.
//   (2) The caller then saw its connection drop and sent an ICE-restart offer.
//       That is an ordinary `offer`; at a callee without a call it fell through
//       to 'incoming' — the full ring for a call the user had long accepted
//       (the same on the app-level banner path when no chat handler took it).
//
// Checked:
//   1. callee 'failed' → the caller gets a hangup and ends too (no ghost timer).
//   2. the caller's ICE-restart offer reaches a callee whose call is gone →
//      no 'incoming' (no re-ring), a hangup goes back, the caller ends.
//   3. a restart offer during a RUNNING call still renegotiates (answer, both
//      stay 'active', no hangup) — unchanged.
//   4. the restart offer carries `restart: true`; the first offer does not.
//   5. use-p2p-handlers: a restart offer that no running call took never
//      reaches the banner branch (source check — warn point).
//   6. 2958kl: a call that ends after its media dropped (the peer's hangup
//      never arrived, the reconnect grace ended it) reports the drop moment,
//      so the call log does not count the 15 s grace as talk time; a call
//      that recovered or ran to its hangup reports none.
//   7. 3536d (#105): destroying a manager without a call emits no state — after
//      a page reload nine idle managers went idle → ended → idle within
//      140 ms; a manager IN a call still ends through 'ended'.
//   8. 3766h: a 'failed' DURING SETUP is not final — the Linux app's libnice
//      said failed 7 s after its answer and stood completed 12 s later, but
//      the callee had hung up at once. It now stays 'connecting' (the connect
//      watchdog decides) and a line that comes up after all goes on.
//      Mutant tests/mutants/tests/call-restart-no-rering.smoke.mjs.patch
//      (the branch hangs up again) → only 8 goes red.
//
// Counter-check: drop the `s.restart` branch in call-machine.ts offer → 2 goes
// red (B surfaces 'incoming'); end the call on 'failed' in the machine's
// mediaFailed → 1 goes red.
//
// Run:  npx tsx tests/call-restart-no-rering.smoke.mjs

import { readFileSync } from "node:fs";
import { stripText } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── Fakes: media, RTCPeerConnection, fetch ──────────────────────────────────
function fakeTrack(kind) {
  return { kind, label: `fake-${kind}`, enabled: true, readyState: "live", stop() { this.readyState = "ended"; }, clone() { return fakeTrack(kind); } };
}
class FakeMediaStream {
  constructor(tracks = []) { this._t = [...tracks]; }
  getTracks() { return [...this._t]; }
  getAudioTracks() { return this._t.filter((t) => t.kind === "audio"); }
  getVideoTracks() { return this._t.filter((t) => t.kind === "video"); }
  addTrack(t) { this._t.push(t); }
  removeTrack(t) { this._t = this._t.filter((x) => x !== t); }
}
globalThis.MediaStream = FakeMediaStream;
try {
  Object.defineProperty(globalThis, "navigator", {
    value: {
      userAgent: "node", language: "de", onLine: true,
      mediaDevices: { getUserMedia: async () => new FakeMediaStream([fakeTrack("audio"), fakeTrack("video")]) },
    },
    configurable: true,
  });
} catch { /* already set */ }

let sdpSeq = 0;
const pcs = [];
class FakePC {
  constructor() {
    this.closed = false;
    this.remoteDescription = null;
    this.localDescription = null;
    this.connectionState = "new";
    this.iceConnectionState = "new";
    pcs.push(this);
  }
  addTrack() { if (this.closed) throw new Error("closed"); }
  async createOffer(opts) { return { type: "offer", sdp: `v=0 offer#${++sdpSeq}${opts?.iceRestart ? " ice-restart" : ""}` }; }
  async createAnswer() { return { type: "answer", sdp: `v=0 answer#${++sdpSeq}` }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription(d) { this.remoteDescription = d; }
  async addIceCandidate() {}
  getSenders() { return []; }
  close() { this.closed = true; }
  /** Test hook: the browser reports a new connection state. */
  report(state) {
    if (this.closed) return;
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}
globalThis.RTCPeerConnection = FakePC;
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => "" });

const { CallManager } = await import("../src/app/lib/call-manager.ts");
const { CallOrchestrator } = await import("../src/app/lib/call-orchestrator.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 30; i++) await tick(); }

const A_ID = "aaaa-caller";
const B_ID = "bbbb-callee";
const ROOM = [A_ID, B_ID].sort().join(":");

/**
 * Caller A = a bare CallManager (the fan-out with one target is exactly that);
 * callee B = a CallOrchestrator, as in ChatScreen — it creates its manager on
 * the first offer and decides what the call window shows.
 * The line carries JSON copies; `cut` drops everything in one direction.
 */
function setup() {
  pcs.length = 0;
  const line = { aToB: [], bToA: [], cutBToA: false };
  const a = new CallManager();
  a.setDeviceIds(A_ID, B_ID);
  const aStates = [];
  a.onStateChange((s) => aStates.push(s));

  const b = new CallOrchestrator({
    sendForRoom: async (_room, signal) => {
      if (line.cutBToA) return true;
      line.bToA.push(signal.action);
      void a.handleSignal(JSON.parse(JSON.stringify(signal)));
      return true;
    },
    connect: () => {},
  });
  b.setDeviceIds(B_ID, A_ID);
  const bStates = [];
  b.onStateChange((s) => bStates.push(s));

  const sendA = async (signal) => {
    line.aToB.push(signal);
    void b.handleSignal(ROOM, JSON.parse(JSON.stringify(signal)));
    return true;
  };
  return { a, b, aStates, bStates, line, sendA };
}

/** A calls, B accepts, both media connections report 'connected'. */
async function connectCall(t) {
  await t.a.startCall("video", t.sendA);
  await settle();
  await t.b.acceptCall();
  await settle();
  for (const pc of pcs) pc.report("connected");
  await settle();
}

// ── 1. callee 'failed' ends the call on both sides ───────────────────────────
console.log("\n── 1. callee connection 'failed' → caller is told ──");
{
  const t = setup();
  await connectCall(t);
  ok(t.a.getState() === "active" && t.b.getState() === "active", "both sides are in the call");
  const bPc = pcs[1];
  bPc.report("failed");
  await settle();
  ok(t.b.getState() === "idle", "callee ended its call");
  ok(t.line.bToA.includes("hangup"), "callee sent a hangup to the caller");
  ok(t.a.getState() === "idle", "caller ended too — no timer running on into the void");
  t.a.destroy(); t.b.destroy();
}

// ── 2. ICE-restart offer at a callee without the call: no re-ring ────────────
console.log("\n── 2. restart offer after the callee's call is gone ──");
{
  const t = setup();
  await connectCall(t);
  // The callee's call ends while its hangup does not get through (line B→A down),
  // the situation the tester saw: A still counts, B has no call any more.
  t.line.cutBToA = true;
  pcs[1].report("failed");
  await settle();
  ok(t.b.getState() === "idle" && t.a.getState() === "active", "callee gone, caller still 'active' (hangup lost)");
  t.line.cutBToA = false;
  const bStatesBefore = t.bStates.length;
  // The caller's connection now drops → it sends its ICE-restart offer.
  pcs[0].report("disconnected");
  await settle();
  const restart = t.line.aToB.filter((s) => s.action === "offer").at(-1);
  ok(restart?.restart === true, "the caller's ICE-restart offer is marked restart: true");
  ok(t.line.aToB.find((s) => s.action === "offer")?.restart === undefined, "the first offer carries no restart mark");
  const after = t.bStates.slice(bStatesBefore);
  ok(!after.includes("incoming"), `callee does NOT ring again (states after: ${after.join(",") || "none"})`);
  ok(t.b.getState() === "idle", "callee stays without a call");
  ok(t.line.bToA.at(-1) === "hangup", "callee answers the stale restart offer with a hangup");
  ok(t.a.getState() === "idle", "caller ends at once instead of waiting out its reconnect grace");
  t.a.destroy(); t.b.destroy();
}

// ── 3. restart offer during a running call still renegotiates ────────────────
console.log("\n── 3. restart offer during the running call ──");
{
  const t = setup();
  await connectCall(t);
  const sentBefore = t.line.bToA.length;
  pcs[0].report("disconnected");
  await settle();
  const sent = t.line.bToA.slice(sentBefore);
  ok(sent.includes("answer"), "callee answers the restart offer (renegotiation)");
  ok(!sent.includes("hangup"), "no hangup during a running call");
  ok(t.b.getState() === "active" && !t.bStates.slice(-1).includes("incoming"), "callee stays 'active', no ring");
  ok(t.a.getState() === "active", "caller stays 'active'");
  t.a.destroy(); t.b.destroy();
}

// ── 4. a plain CallManager (no orchestrator) behaves the same ────────────────
console.log("\n── 4. idle CallManager + restart offer ──");
{
  pcs.length = 0;
  const m = new CallManager();
  m.setDeviceIds(B_ID, A_ID);
  const states = [];
  m.onStateChange((s) => states.push(s));
  const sent = [];
  await m.handleSignal({ _t: "call", action: "offer", callType: "video", sdp: "v=0 x", restart: true }, async (s) => { sent.push(s.action); return true; });
  await settle();
  ok(states.length === 0, "no state change at all (no 'incoming')");
  ok(sent.length === 1 && sent[0] === "hangup", "exactly one hangup back");
  ok(pcs.length === 0, "no peer connection was built for it");
  m.destroy();
}

// ── 5. app-level banner path ─────────────────────────────────────────────────
console.log("\n── 5. use-p2p-handlers: restart offer never reaches the banner ──");
{
  const src = stripText(readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8"));
  const start = src.indexOf("manager.onCallSignal(");
  const body = src.slice(start, start + 20_000);
  const route = body.indexOf("activeChatCallRef.current(roomId, signal)");
  const guard = body.search(/signal\.action === 'offer' && signal\.restart\)/);
  const banner = body.indexOf("if (signal.action === 'offer') {");
  warnPoint(start >= 0 && route >= 0 && guard > route && guard < banner,
    "restart guard sits after the running-call routing and before the banner branch");
  const guardText = body.slice(guard, guard + 300);
  warnPoint(/action: 'hangup'/.test(guardText) && /return;/.test(guardText),
    "the guard answers with a hangup and returns (no setIncomingCall)");
}

// ── 6. 2958kl: the call log stops at the media drop ──────────────────────────
console.log("\n── 6. duration ends where the media dropped ──");
{
  const t = setup();
  await connectCall(t);
  t.line.cutBToA = true;
  const before = Date.now();
  pcs[1].report("disconnected");
  await settle();
  const droppedBy = Date.now();
  await new Promise((r) => setTimeout(r, 30));
  pcs[1].report("failed"); // stands for the grace running out (same hangup path)
  await settle();
  const lost = t.b.getLastMediaLostAt();
  ok(t.b.getState() === "idle", "callee's call ended");
  ok(lost !== null && lost >= before && lost <= droppedBy, `callee reports the drop moment, not the end (${lost === null ? "null" : lost - before} ms after start)`);
  t.a.destroy(); t.b.destroy();
}
{
  const t = setup();
  await connectCall(t);
  pcs[1].report("disconnected");
  await settle();
  pcs[1].report("connected"); // recovered
  await settle();
  t.a.hangup();
  await settle();
  ok(t.b.getState() === "idle", "callee ended on the caller's hangup");
  ok(t.b.getLastMediaLostAt() === null, "a recovered drop is not reported — the duration runs to the hangup");
  t.a.destroy(); t.b.destroy();
}
{
  const src = stripText(readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8"));
  const start = src.indexOf("const logEndedCall = useCallback(");
  const body = src.slice(start, start + 2_000);
  warnPoint(start >= 0 && /getLastMediaLostAt\(\)/.test(body) && /endedAt - meta\.activeAt/.test(body),
    "ChatScreen's call log measures up to the media drop");
}

// ── 7. 3536d: an idle manager has nothing to end ─────────────────────────────
console.log("\n── 7. destroy without a call emits nothing ──");
{
  const states = [];
  for (let i = 0; i < 9; i++) {
    const m = new CallManager();
    m.setDeviceIds(B_ID, A_ID);
    m.onStateChange((s) => states.push(s));
    m.destroy();
  }
  ok(states.length === 0, `nine idle managers destroyed: ${states.length} state changes, not 0`);
  const t = setup();
  await connectCall(t);
  t.a.destroy();
  await settle();
  ok(t.aStates.slice(-2).join(",") === "ended,idle", "a manager in a call still ends through 'ended'");
  const after = t.aStates.length;
  t.a.destroy();
  ok(t.aStates.length === after, "destroying it again adds nothing");
  t.b.destroy();
}

// ── 8. 3766h: 'failed' during setup waits for the watchdog ──────────────────
console.log("\n── 8. callee 'failed' during setup, then the line comes up ──");
{
  const t = setup();
  await t.a.startCall("audio", t.sendA);
  await settle();
  await t.b.acceptCall();
  await settle();
  ok(t.b.getState() === "connecting", `callee is setting up (state ${t.b.getState()})`);
  pcs[1].report("failed");
  await settle();
  ok(t.b.getState() === "connecting", `callee stays 'connecting' after a setup 'failed' (state ${t.b.getState()})`);
  ok(!t.line.bToA.includes("hangup"), "no hangup to the caller");
  ok(t.a.getState() !== "idle", "caller still in the call");
  pcs[1].report("connected");
  pcs[0].report("connected");
  await settle();
  ok(t.a.getState() === "active" && t.b.getState() === "active", "the line came up late — both sides talk");
  t.a.destroy(); t.b.destroy();
}

console.log(failed ? `\n✗ ${failed} failed` : "\n✓ all passed");
process.exit(failed ? 1 : 0);
