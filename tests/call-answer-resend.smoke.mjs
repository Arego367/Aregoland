// Task 4880 — the callee sends its answer again until the media line stands.
//
// Measured 13.11.2026 (test devices kind → elternteil, video call): the callee
// accepted and sent its answer, but the caller could not open that sealed
// frame (OlmNoSessionError ×3 — the pair's Olm session had drifted; the
// repair opened a fresh one a moment later and the callee's later candidates
// came through). The answer was sent exactly once, the caller's offer doubles
// are dropped by the callee as doubles — so nothing ever carried it again: the
// caller rang on, the callee's ICE failed, 90 s and the test ended red.
//
// Checked:
//   1. the first answer lost on the way → it goes again and the caller reaches 'connecting'.
//   2. the callee's own candidates go again with it.
//   3. once the callee's line stands, no further answer goes out.
//   4. (4909) the ICE path alone standing on the callee does not stop it —
//      measured 14.11.2026: the callee's iceConnectionState went 'connected'
//      before the caller held the answer; the resend stopped, the caller
//      never got it. Only the secured line (connectionState) proves it.
//
// Counter-check (tests/mutants/tests/call-answer-resend.smoke.mjs.patch): the
// manager ignores the core's `resendAnswer` → 1 and 2 go red.
//
// Run:  npx tsx tests/call-answer-resend.smoke.mjs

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

console.log("\n── the callee's first answer is lost on the way ──");
{
  pcs.length = 0;
  const line = { bToA: [] };
  let lostAnswer = false;
  const a = new CallManager();
  a.setDeviceIds(A_ID, B_ID);
  const b = new CallOrchestrator({
    sendForRoom: async (_room, signal) => {
      line.bToA.push({ action: signal.action, nonce: signal.nonce, cand: signal.candidate?.candidate });
      // The first answer leaves but never opens over there.
      if (signal.action === "answer" && !lostAnswer) { lostAnswer = true; return true; }
      void a.handleSignal(JSON.parse(JSON.stringify(signal)));
      return true;
    },
    connect: () => {},
  });
  b.setDeviceIds(B_ID, A_ID);
  const sendA = async (signal) => { void b.handleSignal(ROOM, JSON.parse(JSON.stringify(signal))); return true; };
  await a.startCall("video", sendA);
  await settle();
  await b.acceptCall();
  await settle();
  ok(lostAnswer && a.getState() === "ringing", `the first answer is lost — the caller still rings (${a.getState()})`);
  const calleePc = pcs.find((p) => p.localDescription?.type === "answer");
  calleePc?.onicecandidate?.({ candidate: { type: "relay", protocol: "udp", candidate: "candidate:1 1 udp 1 203.0.113.9 3478 typ relay", toJSON() { return { candidate: this.candidate, sdpMid: "0", sdpMLineIndex: 0 }; } } });
  await settle();
  await wait(3400);
  await settle();
  const answers = () => line.bToA.filter((s) => s.action === "answer").length;
  const ices = () => line.bToA.filter((s) => s.action === "ice").length;
  ok(answers() >= 2, `1: the answer went again (${answers()} answers)`);
  ok(a.getState() === "connecting", `1: the caller took it — connecting (${a.getState()})`);
  ok(ices() >= 2, `2: the callee's candidate went again with it (${ices()} candidates)`);
  // 4: only the ICE path comes up — the answer still goes on its beat.
  calleePc.iceConnectionState = "connected";
  calleePc.oniceconnectionstatechange?.();
  await settle();
  const iceOnly = answers();
  await wait(3400);
  await settle();
  ok(answers() > iceOnly, `4: the ICE path alone stands — the answer goes again (${iceOnly} → ${answers()})`);
  calleePc?.report("connected");
  await settle();
  const after = answers();
  await wait(3400);
  ok(answers() === after, `3: the line stands — no further answer (${after} → ${answers()})`);
  a.destroy(); b.destroy();
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncall-answer-resend: all checks passed");
process.exit(0);
