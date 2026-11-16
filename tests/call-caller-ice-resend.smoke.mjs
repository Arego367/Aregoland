// Task 4963 — the caller sends its own candidates again until the media line stands.
//
// Measured 16.11.2026 (test devices safari-mac → kind, twice within 45 min):
// the callee had the offer, accepted and sent its answer, the caller held it
// (its remote side: host/srflx/relay) — but the callee had none of the
// caller's candidates („fern keine", Netzpfad new). They went while it rang;
// the offer resend stops once the callee rings, so a candidate lost on the
// way was never carried again: the caller's path failed, 90 s, red.
//
// Checked:
//   1. the caller's candidates lost on the way → they go again once it holds the answer.
//   2. once the caller's secured line stands, no further candidate goes out.
//
// Counter-check (tests/mutants/tests/call-caller-ice-resend.smoke.mjs.patch): the
// manager ignores the core's `resendIce` → 1 goes red.
//
// Run:  npx tsx tests/call-caller-ice-resend.smoke.mjs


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

const { CallManager } = await import("../src/app/lib/call-manager.ts");
const { CallOrchestrator } = await import("../src/app/lib/call-orchestrator.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 30; i++) await tick(); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const A_ID = "aaaa-caller";
const B_ID = "bbbb-callee";
const ROOM = [A_ID, B_ID].sort().join(":");

const cand = (n) => ({ type: "relay", protocol: "udp", candidate: `candidate:${n} 1 udp 1 203.0.113.${n} 3478 typ relay`, toJSON() { return { candidate: this.candidate, sdpMid: "0", sdpMLineIndex: 0 }; } });

console.log("\n── the caller's candidates are lost on the way ──");
{
  pcs.length = 0;
  const seen = new Set();
  const arrived = [];
  const a = new CallManager();
  a.setDeviceIds(A_ID, B_ID);
  const b = new CallOrchestrator({
    sendForRoom: async (_room, signal) => { void a.handleSignal(JSON.parse(JSON.stringify(signal))); return true; },
    connect: () => {},
  });
  b.setDeviceIds(B_ID, A_ID);
  const sendA = async (signal) => {
    // The first copy of every caller candidate leaves but never arrives.
    if (signal.action === "ice") {
      const key = signal.candidate?.candidate;
      if (!seen.has(key)) { seen.add(key); return true; }
      arrived.push(key);
    }
    void b.handleSignal(ROOM, JSON.parse(JSON.stringify(signal)));
    return true;
  };
  await a.startCall("audio", sendA);
  await settle();
  const callerPc = pcs.find((p) => p.localDescription?.type === "offer");
  callerPc?.onicecandidate?.({ candidate: cand(1) });
  await settle();
  await b.acceptCall();
  await settle();
  callerPc?.onicecandidate?.({ candidate: cand(2) });
  await settle();
  ok(a.getState() === "connecting", `the caller holds the answer — connecting (${a.getState()})`);
  ok(arrived.length === 0, `none of the caller's candidates arrived yet (${arrived.length})`);
  await wait(3400);
  await settle();
  ok(arrived.some((c) => c.includes("candidate:1 ")) && arrived.some((c) => c.includes("candidate:2 ")), `1: the caller's candidates went again — the ringing one and the later one (${arrived.length} arrived)`);
  callerPc?.report("connected");
  await settle();
  const after = arrived.length;
  await wait(3400);
  ok(arrived.length === after, `2: the line stands — no further candidate (${after} → ${arrived.length})`);
  a.destroy(); b.destroy();
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncall-caller-ice-resend: all checks passed");
process.exit(0);
