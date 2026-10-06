// Aufgabe 2943 — hanging up during call setup really cancels the call.
//
// Before: hangup while the permission prompt (getUserMedia) or the TURN fetch
// was pending ran cleanup() to idle, then startCall resumed, built a peer
// connection and sent the offer — the callee rang for up to 30 s and the
// caller's microphone stayed on. On the callee side a hangup during the
// accept's getUserMedia made `this.pc!.addTrack` throw on a null PC ("could not
// accept" + double cleanup).
//
// Checked here with fakes (no browser):
//   1. MediaStreamManager: cleanup() during a pending acquire() → the late
//      stream is stopped and acquire() rejects with MediaAcquireCancelledError.
//   2. CallManager.startCall: hangup during getUserMedia → no offer sent, no
//      peer connection, no error callback, tracks stopped, state idle.
//   3. CallManager.startCall: hangup during the TURN fetch → same.
//   4. CallManager.acceptCall: remote hangup during getUserMedia → no answer,
//      no error callback, tracks stopped, no throw.
//   5. call-ring-sync: isFreshCallHandled rejects stale / bad stamps.
//
// Counter-check: remove the `cancelled()` checks in call-manager.ts or the
// generation check in media-stream-manager.ts → 1–4 go red.
//
// Run:  npx tsx tests/call-setup-cancel.smoke.mjs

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

// ── Fakes: getUserMedia (controllable), MediaStream, RTCPeerConnection, fetch ──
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

let fetchGate = null;
let turnFetches = 0;
globalThis.fetch = async (url) => {
  if (String(url).includes("/turn-credentials")) turnFetches++;
  if (fetchGate) await fetchGate.promise;
  return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
};

const { MediaStreamManager, MediaAcquireCancelledError } = await import("../src/app/lib/media-stream-manager.ts");
const { CallManager } = await import("../src/app/lib/call-manager.ts");
const { isFreshCallHandled, CALL_HANDLED_MAX_AGE_MS } = await import("../src/app/lib/call-ring-sync.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 10; i++) await tick(); }

// ── 1. MediaStreamManager ────────────────────────────────────────────────────
console.log("\n── MediaStreamManager: cleanup during acquire ──");
{
  gumQueue = [];
  const msm = new MediaStreamManager();
  const p = msm.acquire("audio");
  await tick();
  msm.cleanup();
  const track = fakeTrack("audio");
  gumQueue[0].resolve(new FakeMediaStream([track]));
  let err = null;
  try { await p; } catch (e) { err = e; }
  ok(err instanceof MediaAcquireCancelledError, "acquire() rejects with MediaAcquireCancelledError");
  ok(track.readyState === "ended", "the late track is stopped (mic off)");
  ok(msm.getStream() === null, "the manager holds no stream");
}

// ── 2. startCall: hangup during getUserMedia ─────────────────────────────────
console.log("\n── CallManager.startCall: hangup during getUserMedia ──");
{
  gumQueue = [];
  pcCount = 0;
  const sent = [];
  const errors = [];
  const cm = new CallManager();
  cm.onError((e, phase) => errors.push(phase));
  const run = cm.startCall("audio", async (s) => { sent.push(s.action); return true; });
  await tick();
  ok(cm.getState() === "ringing", "state is ringing while the prompt is open");
  cm.hangup();
  const track = fakeTrack("audio");
  gumQueue[0].resolve(new FakeMediaStream([track]));
  await run;
  await settle();
  ok(!sent.includes("offer"), "no offer is sent");
  ok(pcCount === 0, "no peer connection is created");
  ok(errors.length === 0, "no error callback");
  ok(track.readyState === "ended", "acquired track is stopped");
  ok(cm.getState() === "idle", "state stays idle");
  cm.destroy();
}

// ── 3. startCall: hangup during the TURN fetch ───────────────────────────────
console.log("\n── CallManager.startCall: hangup during TURN fetch ──");
{
  gumQueue = [];
  pcCount = 0;
  // 2943cp: since 2961e the TURN fetch is made only with a session token —
  // without one buildIceServers returned at once and this case never held the
  // window it is about (red on main: the offer went out before the hangup).
  setSessionToken("smoke-session");
  turnFetches = 0;
  fetchGate = deferred();
  const sent = [];
  const errors = [];
  const cm = new CallManager();
  cm.onError((e, phase) => errors.push(phase));
  const run = cm.startCall("audio", async (s) => { sent.push(s.action); return true; });
  await tick();
  const track = fakeTrack("audio");
  gumQueue[0].resolve(new FakeMediaStream([track]));
  await settle();
  ok(turnFetches === 1, "setup: the TURN fetch is in flight when the hangup comes");
  cm.hangup();
  fetchGate.resolve();
  fetchGate = null;
  await run;
  await settle();
  ok(!sent.includes("offer"), "no offer is sent");
  ok(pcCount === 0, "no peer connection is created");
  ok(errors.length === 0, "no error callback");
  ok(track.readyState === "ended", "track is stopped");
  ok(cm.getState() === "idle", "state stays idle");
  cm.destroy();
}

// ── 4. acceptCall: caller hangs up during getUserMedia ───────────────────────
console.log("\n── CallManager.acceptCall: remote hangup during getUserMedia ──");
{
  gumQueue = [];
  pcCount = 0;
  const sent = [];
  const errors = [];
  const cm = new CallManager();
  cm.onError((e, phase) => errors.push(phase));
  const send = async (s) => { sent.push(s.action); return true; };
  await cm.handleSignal({ _t: "call", action: "offer", callType: "audio", sdp: "v=0 remote-offer" }, send);
  await settle();
  ok(cm.getState() === "incoming" && pcCount === 1, "incoming with a peer connection");
  const accept = cm.acceptCall();
  await tick();
  await cm.handleSignal({ _t: "call", action: "hangup", callType: "audio" }, send);
  const track = fakeTrack("audio");
  gumQueue[0].resolve(new FakeMediaStream([track]));
  let threw = null;
  try { await accept; } catch (e) { threw = e; }
  await settle();
  ok(threw === null, "acceptCall does not throw");
  ok(!sent.includes("answer"), "no answer is sent");
  ok(errors.length === 0, "no 'could not accept' error callback");
  ok(track.readyState === "ended", "acquired track is stopped");
  ok(cm.getState() === "idle", "state is idle");
  cm.destroy();
}

// ── 5. call_handled freshness ────────────────────────────────────────────────
console.log("\n── call-ring-sync: isFreshCallHandled ──");
{
  const now = Date.parse("2026-10-05T12:00:00Z");
  ok(isFreshCallHandled(new Date(now - 5_000).toISOString(), now), "5 s old → fresh");
  ok(!isFreshCallHandled(new Date(now - CALL_HANDLED_MAX_AGE_MS - 1).toISOString(), now), "older than the window → dropped");
  ok(!isFreshCallHandled(new Date(now - 2 * 3600_000).toISOString(), now), "2 h old replay → dropped");
  ok(!isFreshCallHandled(undefined, now), "missing ts → dropped");
  ok(!isFreshCallHandled("garbage", now), "bad ts → dropped");
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
