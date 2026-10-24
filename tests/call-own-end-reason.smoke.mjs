// 3795 — a call this side ends says why in the call trail.
//
// freund's video call to grosseltern went red with the trail „getUserMedia
// anfordern (Anrufer) › state: ringing → ended › startCall abgebrochen:
// MediaAcquireCancelledError": the call ended during the camera request, and
// nothing said who ended it — the decline of the other end (440an/3483), the
// hang-up button, the test run or the chat closing all run through
// CallOrchestrator.hangup()/destroy() without a line of their own.
//
// HOLDS (real CallOrchestrator + CallManager, fakes for media/RTC/fetch):
//   E1  hangup(why) during the getUserMedia of a one-device call: the trail has
//       „Anruf hier beendet: <why> (state=ringing)" before „ringing → ended"
//   E2  destroy() of a ringing call: „Anruf hier beendet: Chat geschlossen"
//   E3  hangup()/destroy() of an idle chat: no such line (no noise per unmount)
//
// Runs as:  npx tsx tests/call-own-end-reason.smoke.mjs

//       switches the call audio route back; a redial's route is left on (3041m)
//
// Runs as:  npx tsx tests/call-fanout-setup-cancel.smoke.mjs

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
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── fakes: getUserMedia (controllable), MediaStream, RTCPeerConnection, fetch ─
let gumQueue = [];
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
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
      mediaDevices: { getUserMedia: () => { const d = deferred(); gumQueue.push(d); return d.promise; } },
    },
    configurable: true,
  });
} catch { /* already set */ }

let pcCount = 0;
class FakePC {
  constructor() { pcCount++; this.closed = false; this.remoteDescription = null; this.signalingState = "stable"; this.connectionState = "new"; }
  addTrack() { if (this.closed) throw new Error("closed"); }
  async createOffer() { return { type: "offer", sdp: "v=0 fake-offer" }; }
  async createAnswer() { return { type: "answer", sdp: "v=0 fake-answer" }; }
  async setLocalDescription() {}
  async setRemoteDescription(d) { this.remoteDescription = d; }
  async addIceCandidate() {}
  getSenders() { return []; }
  close() { this.closed = true; }
}
globalThis.RTCPeerConnection = FakePC;

const ME = "aaaaaaaaaaaaaaaaaaaaaaaa";
const PEER = "bbbbbbbbbbbbbbbbbbbbbbbb";
globalThis.fetch = async () => {
  return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
};

const { CallOrchestrator } = await import("../src/app/lib/call-orchestrator.ts");
const { callDiagnosticsTrail } = await import("../src/app/lib/call-diagnostics.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

function makeOrch() {
  const o = new CallOrchestrator({
    sendForRoom: async () => true,
    connect: () => {},
    onRoomsChange: () => {},
  });
  o.onStateChange(() => {});
  o.setDeviceIds(ME, PEER);
  return o;
}
const later = async () => { await new Promise((r) => setTimeout(r, 2)); return Date.now(); };

// ── E1: the decline ends the call during the camera request ─────────────────
{
  gumQueue = [];
  const since = await later();
  const o = makeOrch();
  const run = o.startCall("video");
  await settle();
  ok(gumQueue.length === 1, `E1 setup: the camera request is pending (${gumQueue.length})`);
  o.hangup("Ablehnung der Gegenseite");
  gumQueue[0]?.resolve(new FakeMediaStream([fakeTrack("audio"), fakeTrack("video")]));
  await run;
  await settle();
  const trail = callDiagnosticsTrail(since);
  const line = trail.indexOf("Anruf hier beendet: Ablehnung der Gegenseite (state=ringing)");
  const ended = trail.indexOf("state: ringing → ended");
  ok(line >= 0, `E1 the trail names who ended it (${trail})`);
  ok(line >= 0 && ended > line, "E1 … before the call went ringing → ended");
  o.destroy();
}

// ── E2: the chat closes over a ringing call ─────────────────────────────────
{
  gumQueue = [];
  const since = await later();
  const o = makeOrch();
  const run = o.startCall("video");
  await settle();
  gumQueue[0]?.resolve(new FakeMediaStream([fakeTrack("audio"), fakeTrack("video")]));
  await run;
  await settle();
  ok(o.getState() === "ringing", `E2 setup: the call rings (${o.getState()})`);
  o.destroy();
  ok(callDiagnosticsTrail(since).includes("Anruf hier beendet: Chat geschlossen (state=ringing)"),
    `E2 destroy says the chat closed (${callDiagnosticsTrail(since)})`);
}

// ── E3: an idle chat says nothing ───────────────────────────────────────────
{
  const since = await later();
  const o = makeOrch();
  o.hangup("Auflegen gedrückt");
  o.destroy();
  ok(!callDiagnosticsTrail(since).includes("Anruf hier beendet"), `E3 no line without a call (${callDiagnosticsTrail(since)})`);
}

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
