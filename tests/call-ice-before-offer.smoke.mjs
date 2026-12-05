// Task 5950 — the caller's own candidate never goes before its offer.
//
// Measured 05.12.2026 17:36Z (test devices kind2 → kind, calls.accept): the
// caller (WebKitGTK, relay-only, ONE candidate) had the answer, the callee had
// none of the caller's candidates („fern keine", Netzpfad new) — 90 s, red;
// the same shape 27.11 (5396). The connection may give its candidate before
// setLocalDescription resolves; it was queued before the offer, reached the
// callee before any call, was dropped there with its nonce burnt — and every
// resend of it was dropped as a double.
//
// Checked:
//   1. a candidate the connection gives inside setLocalDescription leaves
//      only after the offer.
//   2. it still arrives, so the callee holds the caller's candidate.
//
// Counter-check (tests/mutants/tests/call-ice-before-offer.smoke.mjs.patch): the
// manager queues it at once again → 1 goes red.
//
// Run:  npx tsx tests/call-ice-before-offer.smoke.mjs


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
  async setLocalDescription(d) { this.localDescription = d; if (d.type === "offer" && globalThis.iceInSld) this.onicecandidate?.({ candidate: globalThis.iceInSld }); }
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

console.log("\n── the connection gives a candidate before the offer stands ──");
{
  pcs.length = 0;
  const order = [];
  const a = new CallManager();
  a.setDeviceIds(A_ID, B_ID);
  const b = new CallOrchestrator({
    sendForRoom: async (_room, signal) => { void a.handleSignal(JSON.parse(JSON.stringify(signal))); return true; },
    connect: () => {},
  });
  b.setDeviceIds(B_ID, A_ID);
  let offered = false;
  let iceBeforeOffer = 0;
  const sendA = async (signal) => {
    order.push(signal.action);
    if (signal.action === "offer") offered = true;
    // As at the callee's app: a candidate without a call is dropped.
    if (signal.action === "ice" && !offered) { iceBeforeOffer++; return true; }
    void b.handleSignal(ROOM, JSON.parse(JSON.stringify(signal)));
    return true;
  };
  globalThis.iceInSld = cand(7);
  await a.startCall("audio", sendA);
  await settle();
  globalThis.iceInSld = null;
  const first = order.filter((x) => x === "offer" || x === "ice").slice(0, 2).join(",");
  ok(iceBeforeOffer === 0 && first === "offer,ice", `1: the early candidate left behind the offer (${first}, before: ${iceBeforeOffer})`);
  await b.acceptCall();
  await settle();
  const calleePc = pcs.find((p) => p.remoteDescription?.type === "offer");
  ok(!!calleePc, "the callee set the offer");
  ok(a.getState() === "connecting", `the caller holds the answer — connecting (${a.getState()})`);
  ok(order.includes("ice"), `2: the caller's candidate went out (${order.join(",")})`);
  a.destroy(); b.destroy();
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncall-ice-before-offer: all checks passed");
process.exit(0);
