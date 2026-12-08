// Task 5382 — a group call's mesh line that reports 'disconnected' (a short
// blip: a lost packet, a network switch, the direct-way restart of 5286) is
// not dropped at once. Before, the participant vanished for good from the
// call although both still stood in it („elternteil fiel vor dem Auflegen aus
// dem Anruf", kind, 27.11).
//
// Checked:
//   1. 'disconnected', then 'connected' within the grace: the line and the
//      participant stay, its connection is not closed.
//   2. 'disconnected' past the grace: the line goes, its connection is closed.
//   3. 'failed' ends the line at once, and (6027) its pairs and candidates
//      stand in the call trail first.
//   4. 6087: a participant the server reports gone — its „Teilnehmer gegangen"
//      entry names the frame's reason and the way it came (none = hung up).
//
// Counter-check (tests/mutants/tests/group-call-line-blip.smoke.mjs.patch):
// drop the line on 'disconnected' at once again → 1 goes red.
//
// Run:  npx tsx tests/group-call-line-blip.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.MediaStream = class { getTracks() { return []; } getAudioTracks() { return []; } getVideoTracks() { return []; } addTrack() {} removeTrack() {} };

let turnOn = true;
globalThis.fetch = async (url) => {
  if (turnOn && String(url).includes("/turn-credentials")) {
    return { ok: true, status: 200, json: async () => ({ username: "u", credential: "c", ttl: 3600, urls: ["turn:relay.example:3478"], stunUrls: ["stun:relay.example:3478"] }), text: async () => "" };
  }
  return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
};

let sdpSeq = 0;
/** What getStats says the next connections run on. */
let nextRoute = { local: "relay", remote: "relay" };
class FakePC {
  constructor(config) {
    this.config = { ...config };
    this.policies = [config?.iceTransportPolicy ?? "all"];
    this.closed = false;
    this.remoteDescription = null;
    this.localDescription = null;
    this.signalingState = "stable";
    this.connectionState = "new";
    this.offers = [];
    this.route = { ...nextRoute };
  }
  getConfiguration() { return { ...this.config }; }
  setConfiguration(c) { this.config = { ...c }; this.policies.push(c.iceTransportPolicy); }
  addTrack() {}
  addTransceiver() {}
  addEventListener() {}
  removeEventListener() {}
  async createOffer(opts) { const o = { type: "offer", sdp: `v=0 offer#${++sdpSeq}${opts?.iceRestart ? " ice-restart" : ""}` }; this.offers.push(o.sdp); return o; }
  async createAnswer() { return { type: "answer", sdp: `v=0 answer#${++sdpSeq}` }; }
  async setLocalDescription(d) {
    if (d.type === "rollback") { this.signalingState = "stable"; return; }
    this.localDescription = d;
    this.signalingState = d.type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d) {
    this.remoteDescription = d;
    this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
  }
  async addIceCandidate() {}
  getSenders() { return []; }
  getReceivers() { return []; }
  getTransceivers() { return []; }
  async getStats() {
    return new Map([
      ["T", { id: "T", type: "transport", selectedCandidatePairId: "P" }],
      ["P", { id: "P", type: "candidate-pair", state: "succeeded", nominated: true, localCandidateId: "L", remoteCandidateId: "R", currentRoundTripTime: 0.04 }],
      ["L", { id: "L", type: "local-candidate", candidateType: this.route.local, protocol: "udp" }],
      ["R", { id: "R", type: "remote-candidate", candidateType: this.route.remote, protocol: "udp" }],
    ]);
  }
  close() { this.closed = true; this.signalingState = "closed"; }
  report(state) {
    if (this.closed) return;
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}
globalThis.RTCPeerConnection = FakePC;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { setSessionToken } = await import("../src/app/auth/session-token.ts");
setSessionToken("smoke-session");
const { SpaceCallManager } = await import("../src/app/lib/space-call-manager.ts");
const callDiag = await import("../src/app/lib/call-diagnostics.ts");
callDiag.setCallDiagnosticsEnabled(true);

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 60; i++) await tick(); }

const noop = () => {};
const callbacks = new Proxy({}, { get: () => noop });
const keys = new Map();
const managers = new Map();
/** Offers that went over the wire: [from, to, sdp] once opened. */
const wire = [];

/** One call participant; frames go straight to the target's manager, marked with the sender. */
function participant(id) {
  const m = new SpaceCallManager(callbacks);
  keys.set(id, crypto.getRandomValues(new Uint8Array(32)));
  m.e2ee = { loadOwnKey: async () => keys.get(id), loadPeerKey: async (from) => keys.get(from) ?? null };
  m.wsSend = (frame) => {
    const target = managers.get(frame.targetId);
    if (!target) return;
    const msg = { ...JSON.parse(JSON.stringify(frame)), fromId: id };
    if (msg.type === "space_call_sdp") { wire.push({ from: id, to: frame.targetId, sdpType: msg.sdpType }); target.queueSdp(msg); }
    else if (msg.type === "space_call_ice") void target.handleIce(msg);
  };
  managers.set(id, m);
  return m;
}
const line = (from, to) => managers.get(from).meshPeers.get(to);

/** `from` offers a line to `to`; both connections reach 'connected'. */
async function connect(from, to) {
  await managers.get(from).createMeshOffer(to);
  await settle();
  const a = line(from, to);
  const b = line(to, from);
  b.pc.report("connected");
  a.pc.report("connected");
  await settle();
  return { a, b };
}
const GRACE = 80;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function pair(n) {
  const a = participant(`aaaa-${n}`);
  const b = participant(`bbbb-${n}`);
  a.meshShakyGraceMs = GRACE;
  b.meshShakyGraceMs = GRACE;
  return connect(`aaaa-${n}`, `bbbb-${n}`);
}

console.log("\n── 1: a blip within the grace ──");
{
  const { a } = await pair(1);
  a.pc.report("disconnected");
  await settle();
  ok(line("aaaa-1", "bbbb-1") === a && !a.pc.closed, "1: the line stays while it stands 'disconnected'");
  ok(managers.get("aaaa-1").getParticipants().some((p) => p.deviceId === "bbbb-1"), "1: the participant stays in the call");
  a.pc.report("connected");
  await wait(GRACE * 2);
  ok(line("aaaa-1", "bbbb-1") === a && !a.pc.closed, "1: back 'connected' — the line runs on after the grace");
}

console.log("\n── 2: 'disconnected' past the grace ──");
{
  const { a } = await pair(2);
  a.pc.report("disconnected");
  await wait(GRACE * 2);
  ok(!line("aaaa-2", "bbbb-2") && a.pc.closed, "2: the line went and its connection is closed");
  ok(!managers.get("aaaa-2").getParticipants().some((p) => p.deviceId === "bbbb-2"), "2: the participant left the call");
}

console.log("\n── 3: 'failed' ──");
{
  const { a } = await pair(3);
  a.pc.report("failed");
  await settle();
  ok(!line("aaaa-3", "bbbb-3") && a.pc.closed, "3: a failed line goes at once");
  const trail = callDiag.callKeyLinesSince(0) ?? "";
  ok(/ICE-Paare: Haus-Leitung an=bbbb-3… relay\/relay succeeded gewählt 1; lokal relay 1, fern relay 1/.test(trail), `3: the failed line's pairs stand in the trail (${trail.slice(0, 160)})`);
}

console.log("\n── 4: the server says a participant left ──");
{
  const { a } = await pair(4);
  const m = managers.get("aaaa-4");
  const since = Date.now();
  // The machine's own answer to a running call's leave frame (core house.rs).
  m.machine.act = () => [{ c: "peerGone", id: "bbbb-4" }];
  const frame = { type: "space_call_participant_left", deviceId: "bbbb-4", reason: "disconnected" };
  m.noteLeft(frame, "server");
  m.act({ e: "frame", frame });
  ok(!line("aaaa-4", "bbbb-4") && a.pc.closed, "4: the line went with the leave");
  const trail = callDiag.callDiagnosticsTrail(since);
  ok(/Haus-Anruf Teilnehmer gegangen, Leitung zu: an=bbbb-4… grund=disconnected über=Server/.test(trail), `4: the entry names reason and way (${trail})`);
  const { a: a2 } = await pair(5);
  const m2 = managers.get("aaaa-5");
  m2.machine.act = () => [{ c: "peerGone", id: "bbbb-5" }];
  const plain = { type: "space_call_participant_left", deviceId: "bbbb-5" };
  m2.noteLeft(plain, "house");
  m2.act({ e: "frame", frame: plain });
  ok(a2.pc.closed && /an=bbbb-5… grund=aufgelegt über=Haus-Leitung/.test(callDiag.callDiagnosticsTrail(since)), "4: a leave without reason reads as hung up, over the house line");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ngroup-call-line-blip: all checks passed");
process.exit(0);
