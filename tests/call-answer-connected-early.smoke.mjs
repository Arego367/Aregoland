// Task 3425bh — a caller whose media line comes up while it is still applying
// the answer goes 'active', not into the connect timeout.
//
// Measured in tests/call-2ctx-e2e.spec.ts (video call, loopback): the caller's
// connection reported 'connected' while `handleAnswer` was still awaiting
// setRemoteDescription and the queued candidates. Its 'connected' event found
// the call still 'ringing' (`onMediaConnected` promotes only from
// 'connecting'), the state went ringing → connecting AFTERWARDS, nothing
// promoted it, and the connect timeout hung up a working call. A fast line hits
// it; faster Signal handling (3425bh) made the test hit it every time.
//
// Checked:
//   1. connected DURING the answer → the caller is 'active' right after it.
//   2. connected only AFTER the answer (the usual order) → 'active' as before.
//   3. no connection → the caller stays 'connecting' (no false 'active').
//
// Counter-check: report `connected: false` from call-manager.ts applyAnswer
// (the machine then never hears the line came up early) → 1 goes red.
//
// Run:  npx tsx tests/call-answer-connected-early.smoke.mjs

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
      // gumDelay: how long the camera/microphone takes to open (test 4)
      mediaDevices: { getUserMedia: async () => { if (globalThis.gumDelay) await new Promise((r) => setTimeout(r, globalThis.gumDelay)); return new FakeMediaStream([fakeTrack("audio"), fakeTrack("video")]); } },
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


/** The browser reports 'connected' while the answer is being applied. */
class EarlyPC extends FakePC {
  async setRemoteDescription(d) {
    this.remoteDescription = d;
    if (d.type === "answer") {
      this.iceConnectionState = "connected";
      this.oniceconnectionstatechange?.();
      this.report("connected");
    }
  }
}

const { CallManager } = await import("../src/app/lib/call-manager.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 30; i++) await tick(); }

async function caller(PC) {
  globalThis.RTCPeerConnection = PC;
  pcs.length = 0;
  const a = new CallManager();
  a.setDeviceIds("aaaa-caller", "bbbb-callee");
  const states = [];
  a.onStateChange((s) => states.push(s));
  await a.startCall("audio", async () => true);
  await settle();
  await a.handleSignal({ _t: "call", action: "ringing", callType: "audio" });
  await a.handleSignal({ _t: "call", action: "answer", callType: "audio", sdp: "v=0 answer" });
  await settle();
  return { a, states, pc: pcs[pcs.length - 1] };
}

console.log("\n── 1. connected while the answer is applied ──");
{
  const { a, states } = await caller(EarlyPC);
  ok(a.getState() === "active", `1: the caller is active (state ${a.getState()}, path ${states.join(" → ")})`);
  a.hangup();
}

console.log("\n── 2. connected after the answer ──");
{
  const { a, pc } = await caller(FakePC);
  ok(a.getState() === "connecting", "2: connecting after the answer");
  pc.report("connected");
  await settle();
  ok(a.getState() === "active", "2: active once the line connects");
  a.hangup();
}

console.log("\n── 3. no connection ──");
{
  const { a } = await caller(FakePC);
  ok(a.getState() === "connecting", "3: stays connecting while nothing connected");
  a.hangup();
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\ncall-answer-connected-early: all checks passed");
process.exit(0);
