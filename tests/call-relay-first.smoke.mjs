// Task 5285 (Aras 5284) — the 1:1 call starts over the relay, the direct way
// takes over in the running call, and both ends show the same state.
//
// Before: the call's connection gathered every candidate type and ICE probed
// direct pairs first; the relay pair came last. And the callee went 'active'
// on its ICE path alone, before the caller even held the answer — the callee
// showed the running call while the caller still showed „connecting".
//
// Checked:
//   1. with relay credentials both ends build their connection relay-only;
//      the callee pools its candidates while it rings.
//   2. the callee's ICE path alone does not make it 'active'; the secured
//      line (connectionState 'connected') does, on both ends.
//   3. over the relay: both ends open their line to all candidate types and
//      the caller makes ONE ICE restart (marked restart, answered in the
//      running call) — the call stays 'active' throughout.
//   4. a line that already runs direct makes no restart.
//   5. without relay credentials: all candidate types from the start.
//   6. a chat line that runs direct: the call starts with all types.
//   7. deliveryLineIsDirect (the probe the orchestrator wires): direct only for a
//      connected line whose selected pair has no relay end.
//   8. (5287) the switch „Anrufe über den Server starten" off: all candidate
//      types from the start although relay credentials are there; never set
//      reads on; on again: relay-only again.
//   9. (5479) a WebKitGTK end (the Linux app) never calls setConfiguration on
//      its running line — there that rebuilds the line and its audio stops
//      (measured in 5442); it stays on the relay. As callee the caller still
//      opens and restarts; as caller it makes no restart.
//
// Counter-check (tests/mutants/tests/call-relay-first.smoke.mjs.patch): let the ICE path promote again in call-manager.ts
// (drop `&& lineSecured(pc)` in oniceconnectionstatechange) → 2 goes red;
// drop `void this.lookForDirect(pc)` → 3 goes red.
// (tests/mutants/tests/call-relay-first-gtk.smoke.mjs.patch): drop the gtkEnd
// return in openAllPaths → 9 goes red.
//
// Run:  npx tsx tests/call-relay-first.smoke.mjs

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

let turnOn = true;
globalThis.fetch = async (url) => {
  if (turnOn && String(url).includes("/turn-credentials")) {
    return { ok: true, status: 200, json: async () => ({ username: "u", credential: "c", ttl: 3600, urls: ["turn:relay.example:3478"], stunUrls: ["stun:relay.example:3478"] }), text: async () => "" };
  }
  return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
};

let sdpSeq = 0;
const pcs = [];
class FakePC {
  constructor(config) {
    this.config = { ...config };
    this.policies = [config?.iceTransportPolicy ?? "all"];
    this.closed = false;
    this.remoteDescription = null;
    this.localDescription = null;
    this.signalingState = "stable";
    this.connectionState = "new";
    this.iceConnectionState = "new";
    this.offers = [];
    /** What getStats says the media runs on. */
    this.route = { local: "relay", remote: "relay" };
    this.listeners = new Map();
    pcs.push(this);
  }
  getConfiguration() { return { ...this.config }; }
  setConfiguration(c) { this.config = { ...c }; this.policies.push(c.iceTransportPolicy); }
  addTrack() { if (this.closed) throw new Error("closed"); }
  addEventListener(k, fn) { this.listeners.set(k, [...(this.listeners.get(k) ?? []), fn]); }
  removeEventListener(k, fn) { this.listeners.set(k, (this.listeners.get(k) ?? []).filter((f) => f !== fn)); }
  async createOffer(opts) { const o = { type: "offer", sdp: `v=0 offer#${++sdpSeq}${opts?.iceRestart ? " ice-restart" : ""}` }; this.offers.push(o.sdp); return o; }
  async createAnswer() { return { type: "answer", sdp: `v=0 answer#${++sdpSeq}` }; }
  async setLocalDescription(d) {
    this.localDescription = d;
    this.signalingState = d.type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d) {
    this.remoteDescription = d;
    this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
  }
  async addIceCandidate() {}
  getSenders() { return []; }
  getTransceivers() { return []; }
  async getStats() {
    return new Map([
      ["T", { id: "T", type: "transport", selectedCandidatePairId: "P" }],
      ["P", { id: "P", type: "candidate-pair", state: "succeeded", nominated: true, localCandidateId: "L", remoteCandidateId: "R", currentRoundTripTime: 0.04 }],
      ["L", { id: "L", type: "local-candidate", candidateType: this.route.local, protocol: "udp" }],
      ["R", { id: "R", type: "remote-candidate", candidateType: this.route.remote, protocol: "udp" }],
    ]);
  }
  close() { this.closed = true; }
  report(state) {
    if (this.closed) return;
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
  reportIce(state) {
    if (this.closed) return;
    this.iceConnectionState = state;
    this.oniceconnectionstatechange?.();
  }
}
globalThis.RTCPeerConnection = FakePC;

const { setSessionToken } = await import("../src/app/auth/session-token.ts");
setSessionToken("smoke-session");
const { CallManager } = await import("../src/app/lib/call-manager.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 40; i++) await tick(); }

/** Two managers wired to each other; the call is accepted. */
const GTK_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
async function call({ probe, uaA = "node", uaB = "node" } = {}) {
  pcs.length = 0;
  globalThis.navigator.userAgent = uaA;
  const a = new CallManager();
  globalThis.navigator.userAgent = uaB;
  const b = new CallManager();
  globalThis.navigator.userAgent = "node";
  a.setDeviceIds("aaaa-caller", "bbbb-callee");
  b.setDeviceIds("bbbb-callee", "aaaa-caller");
  if (probe) { a.setChatLineProbe(probe); b.setChatLineProbe(probe); }
  const aToB = [];
  const sendB = async (s) => { void a.handleSignal(JSON.parse(JSON.stringify(s))); return true; };
  const sendA = async (s) => { aToB.push(s); void b.handleSignal(JSON.parse(JSON.stringify(s)), sendB); return true; };
  await a.startCall("audio", sendA);
  await settle();
  await b.acceptCall();
  await settle();
  const pcA = pcs.find((p) => p.offers.length > 0);
  const pcB = pcs.find((p) => p !== pcA);
  return { a, b, pcA, pcB, aToB };
}

console.log("\n── 5: no relay credentials (first: the credentials are kept once fetched) ──");
{
  turnOn = false;
  const { a, b, pcA, pcB } = await call();
  ok(pcA?.config.iceTransportPolicy === "all" && pcB?.config.iceTransportPolicy === "all", `5: all types from the start (${pcA?.config.iceTransportPolicy}/${pcB?.config.iceTransportPolicy})`);
  a.hangup(); b.destroy(); a.destroy();
  turnOn = true;
  await settle();
}

console.log("\n── 1+2: relay-only start, the same state on both ends ──");
{
  const { a, b, pcA, pcB, aToB } = await call();
  ok(pcA?.config.iceTransportPolicy === "relay", `1: the caller's connection starts relay-only (${pcA?.config.iceTransportPolicy})`);
  ok(pcB?.config.iceTransportPolicy === "relay", `1: the callee's connection starts relay-only (${pcB?.config.iceTransportPolicy})`);
  ok(pcB?.config.iceCandidatePoolSize === 1, "1: the callee gathers while it rings (pool 1)");
  ok(a.getState() === "connecting" && b.getState() === "connecting", `2: both connecting after accept (${a.getState()}/${b.getState()})`);
  pcB.reportIce("connected");
  await settle();
  ok(b.getState() === "connecting", `2: the callee's ICE path alone is no running call (${b.getState()})`);
  pcB.report("connected");
  pcA.reportIce("connected");
  pcA.report("connected");
  await settle();
  ok(a.getState() === "active" && b.getState() === "active", `2: the secured line — both active (${a.getState()}/${b.getState()})`);

  console.log("\n── 3: the direct way in the running call ──");
  ok(pcA.policies.at(-1) === "all", `3: the caller's line takes all types now (${pcA.policies.join(" → ")})`);
  ok(pcB.policies.at(-1) === "all", `3: the callee's line takes all types now (${pcB.policies.join(" → ")})`);
  const restarts = aToB.filter((s) => s.action === "offer" && s.restart === true);
  ok(restarts.length === 1 && /ice-restart/.test(restarts[0].sdp), `3: one ICE-restart offer went out (${restarts.length})`);
  ok(pcB.localDescription?.type === "answer" && pcB.remoteDescription?.sdp === restarts[0]?.sdp, "3: the callee answered it in the running call");
  ok(pcA.signalingState === "stable", `3: the caller holds the restart's answer (${pcA.signalingState})`);
  ok(a.getState() === "active" && b.getState() === "active", `3: the call stays active throughout (${a.getState()}/${b.getState()})`);
  pcA.report("connected");
  await settle();
  ok(aToB.filter((s) => s.action === "offer" && s.restart === true).length === 1, "3: once per call — a second 'connected' makes no second restart");
  a.hangup(); b.destroy(); a.destroy();
  await settle();
}

console.log("\n── 4: the line runs direct already ──");
{
  globalThis.RTCPeerConnection = class extends FakePC { constructor(c) { super(c); this.route = { local: "host", remote: "srflx" }; } };
  const { a, b, pcA, pcB, aToB } = await call();
  pcB.report("connected"); pcA.report("connected");
  await settle();
  ok(a.getState() === "active", "4: active");
  ok(!aToB.some((s) => s.action === "offer" && s.restart), "4: no restart on a direct line");
  a.hangup(); b.destroy(); a.destroy();
  globalThis.RTCPeerConnection = FakePC;
  await settle();
}

console.log("\n── 6: the chat line runs direct ──");
{
  const { a, b, pcA, pcB } = await call({ probe: async () => true });
  ok(pcA?.config.iceTransportPolicy === "all" && pcB?.config.iceTransportPolicy === "all", `6: the call starts with all types (${pcA?.config.iceTransportPolicy}/${pcB?.config.iceTransportPolicy})`);
  a.hangup(); b.destroy(); a.destroy();
}

console.log("\n── 7: the chat line's way (deliveryLineIsDirect, 5285b) ──");
{
  const { registerDeliveryLineLookup, deliveryLineIsDirect } = await import("../src/app/lib/delivery-diag.ts");
  const line = (local, remote, ice) => {
    const pc = new FakePC({});
    pc.route = { local, remote };
    pc.iceConnectionState = ice;
    return pc;
  };
  const lines = new Map([
    ["direct", line("host", "srflx", "connected")],
    ["relayed", line("relay", "host", "connected")],
    ["checking", line("host", "host", "checking")],
  ]);
  registerDeliveryLineLookup((room) => lines.get(room) ?? null);
  ok(await deliveryLineIsDirect("direct") === true, "7: a connected line on a direct pair is direct");
  ok(await deliveryLineIsDirect("relayed") === false, "7: a line through the relay is not");
  ok(await deliveryLineIsDirect("checking") === false, "7: a line still checking is not");
  ok(await deliveryLineIsDirect("none") === false, "7: no line is not");
}

console.log("\n── 8: the relay-start switch (5287) ──");
{
  const { loadRelayStart, setRelayStart } = await import("../src/app/lib/call-path.ts");
  ok(loadRelayStart() === true, "8: never set → calls start over the relay");
  ok(setRelayStart(false) === true && loadRelayStart() === false, "8: switched off, it reads off");
  {
    const { a, b, pcA, pcB } = await call();
    ok(pcA?.config.iceTransportPolicy === "all" && pcB?.config.iceTransportPolicy === "all", `8: off → all types from the start (${pcA?.config.iceTransportPolicy}/${pcB?.config.iceTransportPolicy})`);
    a.hangup(); b.destroy(); a.destroy();
    await settle();
  }
  setRelayStart(true);
  {
    const { a, b, pcA, pcB } = await call();
    ok(pcA?.config.iceTransportPolicy === "relay" && pcB?.config.iceTransportPolicy === "relay", `8: on again → relay-only (${pcA?.config.iceTransportPolicy}/${pcB?.config.iceTransportPolicy})`);
    a.hangup(); b.destroy(); a.destroy();
    await settle();
  }
}

console.log("\n── 9: a WebKitGTK end keeps its line's configuration (5479) ──");
{
  const isGtk = (await import("../src/app/lib/frame-e2ee.ts")).isLinuxWebKit;
  ok(isGtk(GTK_UA) && !isGtk("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36")
    && !isGtk("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36")
    && !isGtk("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"),
    "9: only WebKit on Linux counts as WebKitGTK");
  {
    const { a, b, pcA, pcB, aToB } = await call({ uaB: GTK_UA });
    pcB.report("connected"); pcA.report("connected");
    await settle();
    ok(pcB.policies.length === 1 && pcB.config.iceTransportPolicy === "relay", `9: the WebKitGTK callee never sets a new configuration (${pcB.policies.join(" → ")})`);
    ok(pcA.policies.at(-1) === "all", `9: the caller still opens to all types (${pcA.policies.join(" → ")})`);
    ok(aToB.filter((s) => s.action === "offer" && s.restart === true).length === 1, "9: the caller still makes its one restart");
    ok(a.getState() === "active" && b.getState() === "active", `9: the call stays active (${a.getState()}/${b.getState()})`);
    a.hangup(); b.destroy(); a.destroy();
    await settle();
  }
  {
    const { a, b, pcA, pcB, aToB } = await call({ uaA: GTK_UA });
    pcB.report("connected"); pcA.report("connected");
    await settle();
    ok(pcA.policies.length === 1 && pcA.config.iceTransportPolicy === "relay", `9: the WebKitGTK caller never sets a new configuration (${pcA.policies.join(" → ")})`);
    ok(!aToB.some((s) => s.action === "offer" && s.restart), "9: the WebKitGTK caller makes no restart — its line stays on the relay");
    ok(pcB.policies.at(-1) === "all", `9: the callee still opens to all types (${pcB.policies.join(" → ")})`);
    ok(a.getState() === "active" && b.getState() === "active", `9: the call stays active (${a.getState()}/${b.getState()})`);
    a.hangup(); b.destroy(); a.destroy();
    await settle();
  }
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncall-relay-first: all checks passed");
process.exit(0);
