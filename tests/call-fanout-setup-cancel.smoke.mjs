// 2943bi / 3006a — hanging up a multi-device call during setup cancels the
// whole fan-out.
//
// With more than one target device the orchestrator asks for the mic ONCE
// (shared getUserMedia) before any target manager starts. Before 2943bi a
// hangup or destroy while that prompt was pending hit only idle managers (their
// own hangup is a no-op then): the fan-out resumed, every target got an offer
// and rang for up to 30 s, and the shared mic stayed on (card 4.56).
// `tests/call-setup-cancel.smoke.mjs` covers the single CallManager; this one
// covers the orchestrator's generation check.
//
// HOLDS (real CallOrchestrator + CallManager, fakes for media/RTC/fetch;
// the second device comes in through the guardian-target override):
//   O1  anchor: an uncancelled two-device call announces both rooms, sends an
//       offer into each and keeps the shared mic live
//   O2  hangup during the shared getUserMedia: no offer to any device, no peer
//       connection, the shared track is stopped, no per-target mic request
//   O3  … the call rooms go back to [] and the state stays idle
//   O4  destroy during the shared getUserMedia: the same — nothing sent, mic off
//   O5  a new call after a cancelled one starts normally (generation, not a latch)
//   O6  redial while the cancelled call's mic prompt is still open: when that
//       old prompt resolves it releases only its own managers — the redial
//       still sends its offers and keeps its mic (3006a)
//   O7  on the Android shell: a call cancelled during the shared prompt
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
const PEER2 = "cccccccccccccccccccccccc";
globalThis.fetch = async (url) => {
  if (String(url).includes("/call/guardian-targets")) {
    return { ok: true, status: 200, json: async () => ({ targets: [PEER2] }) };
  }
  return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
};

const { CallOrchestrator } = await import("../src/app/lib/call-orchestrator.ts");
const { resolveGuardianTargets } = await import("../src/app/lib/signal/guardian-targets.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

setSessionToken("smoke-session");
const resolved = await resolveGuardianTargets(ME, null, PEER, {});
ok(resolved.length === 1 && resolved[0] === PEER2, "setup: the second device is known as a call target");

function makeOrch() {
  const sent = [];
  const roomsSeen = [];
  const states = [];
  const o = new CallOrchestrator({
    sendForRoom: async (room, s) => { sent.push({ room, action: s.action }); return true; },
    connect: () => {},
    onRoomsChange: (rooms) => roomsSeen.push([...rooms]),
  });
  o.onStateChange((s) => states.push(s));
  o.setDeviceIds(ME, PEER);
  return { o, sent, roomsSeen, states };
}

// ── O1 anchor: uncancelled fan-out ──────────────────────────────────────────
{
  gumQueue = [];
  pcCount = 0;
  const { o, sent, roomsSeen } = makeOrch();
  const run = o.startCall("audio");
  await tick();
  ok(roomsSeen[0]?.length === 2, `O1 anchor: two target rooms are announced (${roomsSeen[0]?.length})`);
  ok(gumQueue.length === 1, `O1 anchor: the mic is asked for once (${gumQueue.length})`);
  const track = fakeTrack("audio");
  gumQueue[0]?.resolve(new FakeMediaStream([track]));
  await run;
  await settle();
  const offerRooms = new Set(sent.filter((s) => s.action === "offer").map((s) => s.room));
  ok(offerRooms.size === 2, `O1 anchor: an offer goes into each room (${offerRooms.size})`);
  ok(track.readyState === "live", "O1 anchor: the shared mic is live");
  o.hangup();
  o.destroy();
}

// ── O2/O3: hangup during the shared getUserMedia ────────────────────────────
{
  gumQueue = [];
  pcCount = 0;
  const { o, sent, roomsSeen, states } = makeOrch();
  const run = o.startCall("audio");
  await tick();
  ok(gumQueue.length === 1, "O2 setup: the shared mic prompt is pending");
  o.hangup();
  const track = fakeTrack("audio");
  gumQueue[0]?.resolve(new FakeMediaStream([track]));
  await run;
  await settle();
  ok(!sent.some((s) => s.action === "offer"), `O2 no offer goes to any device (${sent.map((s) => s.action).join(",")})`);
  ok(pcCount === 0, `O2 no peer connection is created (${pcCount})`);
  ok(track.readyState === "ended", "O2 the shared mic track is stopped");
  ok(gumQueue.length === 1, `O2 no target asks for its own mic afterwards (${gumQueue.length})`);
  ok(roomsSeen.at(-1)?.length === 0, `O3 the call rooms go back to [] (${JSON.stringify(roomsSeen.at(-1))})`);
  ok(o.getState() === "idle" && !states.includes("ringing"),
    `O3 the state stays idle (${o.getState()}; seen ${states.join(",") || "none"})`);

  // ── O5: the next call works ───────────────────────────────────────────────
  gumQueue = [];
  const next = o.startCall("audio");
  await tick();
  ok(gumQueue.length === 1, "O5 a new call after the cancelled one asks for the mic again");
  gumQueue[0]?.resolve(new FakeMediaStream([fakeTrack("audio")]));
  await next;
  await settle();
  const offers = new Set(sent.filter((s) => s.action === "offer").map((s) => s.room));
  ok(offers.size === 2, `O5 … and sends its offers to both devices (${offers.size})`);
  o.hangup();
  o.destroy();
}

// ── O6: redial before the cancelled prompt resolves ─────────────────────────
{
  gumQueue = [];
  pcCount = 0;
  const { o, sent } = makeOrch();
  const first = o.startCall("audio");
  await tick();
  o.hangup();
  const second = o.startCall("audio");
  await tick();
  ok(gumQueue.length === 2, `O6 setup: both mic prompts are pending (${gumQueue.length})`);
  const oldTrack = fakeTrack("audio");
  gumQueue[0]?.resolve(new FakeMediaStream([oldTrack]));
  await first;
  await settle();
  const newTrack = fakeTrack("audio");
  gumQueue[1]?.resolve(new FakeMediaStream([newTrack]));
  await second;
  await settle();
  const offers = new Set(sent.filter((s) => s.action === "offer").map((s) => s.room));
  ok(oldTrack.readyState === "ended", "O6 the cancelled call's mic is stopped");
  ok(offers.size === 2, `O6 the redial still sends its offers to both devices (${offers.size})`);
  ok(newTrack.readyState === "live", "O6 … and keeps its own mic live");
  o.hangup();
  o.destroy();
}

// ── O4: destroy during the shared getUserMedia ──────────────────────────────
{
  gumQueue = [];
  pcCount = 0;
  const { o, sent } = makeOrch();
  const run = o.startCall("video");
  await tick();
  o.destroy();
  const a = fakeTrack("audio");
  const v = fakeTrack("video");
  gumQueue[0]?.resolve(new FakeMediaStream([a, v]));
  await run;
  await settle();
  ok(sent.length === 0, `O4 destroy during the prompt: nothing is sent (${sent.length})`);
  ok(pcCount === 0, "O4 … no peer connection");
  ok(a.readyState === "ended" && v.readyState === "ended", "O4 … mic and camera are stopped");
}

// ── O7: the phone's call audio route after a cancelled setup (3041m) ────────
// On the Android shell the orchestrator switches the audio route to call mode
// before the shared mic prompt. Cancelled during the prompt, it switches it
// back — but only when no newer call holds managers: a redial keeps its route.
{
  const audioModes = [];
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    invoke: async (cmd, args) => {
      if (cmd === "plugin:aregolandnative|shell_info") return { platform: "android" };
      if (cmd === "plugin:aregolandnative|set_call_audio_mode") audioModes.push(args.active);
      return null;
    },
  };
  const { initNativeBridge } = await import("../src/app/lib/native/bridge.ts");
  await initNativeBridge();
  const route = () => audioModes.at(-1);

  gumQueue = [];
  let { o } = makeOrch();
  const run = o.startCall("audio");
  await tick();
  await settle();
  ok(route() === true, `O7 setup: call mode is on before the mic prompt (${JSON.stringify(audioModes)})`);
  o.hangup();
  gumQueue[0]?.resolve(new FakeMediaStream([fakeTrack("audio")]));
  await run;
  await settle();
  ok(route() === false, `O7 hangup during the prompt: the audio route goes back (${JSON.stringify(audioModes)})`);
  o.destroy();

  gumQueue = [];
  audioModes.length = 0;
  ({ o } = makeOrch());
  const first = o.startCall("audio");
  await tick();
  o.hangup();
  const second = o.startCall("audio");
  await tick();
  await settle();
  gumQueue[0]?.resolve(new FakeMediaStream([fakeTrack("audio")]));
  await first;
  await settle();
  ok(route() === true, `O7 redial: the cancelled call's late prompt leaves the redial's call mode on (${JSON.stringify(audioModes)})`);
  gumQueue[1]?.resolve(new FakeMediaStream([fakeTrack("audio")]));
  await second;
  await settle();
  ok(route() === true, `O7 … and it stays on while the redial runs (${JSON.stringify(audioModes)})`);
  o.hangup();
  o.destroy();
  delete globalThis.__TAURI_INTERNALS__;
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
