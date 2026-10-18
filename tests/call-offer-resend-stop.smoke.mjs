// Task 3426p — the caller stops re-sending its offer once the callee rings.
//
// Live test 3426f (Emu A → Emu B): after „Annehmen" the caller stayed on
// „Es klingelt …" for 6–12 s while the callee already counted; a hang-up in
// that window logged „Keine Antwort". Cause: while ringing, the caller re-sent
// the offer plus every ICE candidate every 0.7–2 s (538af/739ad), each sealed
// again through the one Signal session per peer — whose lock runs encrypt and
// decrypt one after another on both devices. The callee's answer queued behind
// that pile. The callee's 'ringing' signal says the offer arrived; from there
// on the resend is pure load.
//
// Checked:
//   1. after the callee's 'ringing' no further offer goes out (2.5 s waited).
//   2. without a 'ringing' (callee not there) the offer is still re-sent.
//   3. a callaccept after the ring (callee woke from a closed app) still pulls
//      the offer once more.
//   4. 3426aa: the callee's 'accepted' goes out the moment Accept is pressed —
//      before its camera opens (slow on the emulators) and before the answer;
//      the caller hears it (onRemoteAccepted), stays 'ringing' until the
//      answer, and a later callaccept pulls no further offer.
//
// Counter-check: drop `this.offerArrived = true` in the 'ringing' case of
// call-manager.ts handleSignal → 1 goes red.
//
// Run:  npx tsx tests/call-offer-resend-stop.smoke.mjs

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

/** Caller A = a bare CallManager, callee B = a CallOrchestrator (as in ChatScreen). */
function setup({ deliver = true } = {}) {
  pcs.length = 0;
  const line = { aToB: [], bToA: [] };
  const a = new CallManager();
  a.setDeviceIds(A_ID, B_ID);
  const b = new CallOrchestrator({
    sendForRoom: async (_room, signal) => {
      line.bToA.push(signal.action);
      void a.handleSignal(JSON.parse(JSON.stringify(signal)));
      return true;
    },
    connect: () => {},
  });
  b.setDeviceIds(B_ID, A_ID);
  const sendA = async (signal) => {
    line.aToB.push(signal.action);
    if (deliver) void b.handleSignal(ROOM, JSON.parse(JSON.stringify(signal)));
    return true;
  };
  const offers = () => line.aToB.filter((x) => x === "offer").length;
  return { a, b, line, sendA, offers };
}

console.log("\n── 1. the callee rings → no further offer ──");
{
  const t = setup();
  await t.a.startCall("audio", t.sendA);
  await settle();
  ok(t.line.bToA.includes("ringing"), "callee answered 'ringing'");
  const after = t.offers();
  await wait(2500);
  ok(t.offers() === after, `no offer re-sent after the ring (${after} → ${t.offers()})`);
  ok(t.a.getState() === "ringing", "caller still rings, waiting for the accept");
  t.a.destroy(); t.b.destroy();
}

console.log("\n── 2. no callee on the line → the offer is still re-sent ──");
{
  const t = setup({ deliver: false });
  await t.a.startCall("audio", t.sendA);
  await settle();
  await wait(1600);
  ok(t.offers() >= 3, `offer re-sent while nobody rings (${t.offers()} offers)`);
  t.a.destroy(); t.b.destroy();
}

console.log("\n── 3. callaccept after the ring still pulls the offer ──");
{
  const t = setup();
  await t.a.startCall("audio", t.sendA);
  await settle();
  const after = t.offers();
  t.a.noteRemoteAcceptPending();
  await settle();
  ok(t.offers() === after + 1, `one more offer on the callaccept (${after} → ${t.offers()})`);
  t.a.destroy(); t.b.destroy();
}

console.log("\n── 4. 'accepted' before the camera opens ──");
{
  const t = setup();
  const heard = [];
  t.a.onRemoteAccepted(() => heard.push(Date.now()));
  await t.a.startCall("video", t.sendA);
  await settle();
  globalThis.gumDelay = 400;
  const accepting = t.b.acceptCall();
  await settle();
  ok(t.line.bToA.includes("accepted") && !t.line.bToA.includes("answer"), "'accepted' out, the answer not yet (camera still opening)");
  ok(heard.length === 1, "caller heard the accept");
  ok(t.a.getState() === "ringing", "caller waits for the answer in 'ringing'");
  const before = t.offers();
  t.a.noteRemoteAcceptPending();
  await settle();
  ok(t.offers() === before, "a callaccept after the 'accepted' pulls no further offer");
  await accepting;
  await settle();
  globalThis.gumDelay = 0;
  ok(t.line.bToA.indexOf("accepted") < t.line.bToA.indexOf("answer"), "'accepted' went before the answer");
  ok(t.a.getState() === "connecting", "answer arrived — caller connecting");
  t.a.destroy(); t.b.destroy();
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
