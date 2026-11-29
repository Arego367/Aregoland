// Task 5286 (Aras 5284) — a person who joins a running group call hears the
// others at once over the relay; each of his lines finds its direct way on
// its own in the running call; the lines already running are not touched.
//
// The group call (house call, Kreis/chat group call) is a mesh: one
// connection per pair (space-call-manager.ts). Before, every new line
// gathered all candidate types and ICE probed direct pairs first — the
// joiner heard nobody until each pair's probing was through.
//
// Checked:
//   1. with relay credentials both ends of a new line build it relay-only.
//   2. on the line's secured connection both ends open it to all candidate
//      types; the end that made the first offer makes ONE ICE restart on
//      that line (sealed, answered as a renegotiation on the same connection).
//   3. a line that runs direct already makes no restart.
//   4. a third person joins A and B, who run direct: C's two lines start
//      relay-only and each looks for its direct way; the A–B line gets no
//      new offer and no new configuration.
//   5. without relay credentials: all candidate types from the start.
//   6. (5436) a line without the frame layer (a WebKitGTK end) makes no
//      restart — Apple WebKit refused that end's restart offer and the line
//      carried nothing; it stays on the relay. (5442) The WebKitGTK end itself
//      never calls setConfiguration on it — there that rebuilds the running
//      line and its audio stops; the other end still opens to all types.
//
// Counter-check (tests/mutants/tests/group-call-relay-first.smoke.mjs.patch):
// drop `void this.lookForDirectMesh(meshPeer)` in space-call-manager.ts → 2 and 4 go red.
// (tests/mutants/tests/group-call-relay-first-plain.smoke.mjs.patch): drop the
// plainFrames return in lookForDirectMesh → 6 goes red.
// (tests/mutants/tests/group-call-relay-first-gtk.smoke.mjs.patch): drop the
// ownFramesWork return in openMeshPaths → 6 goes red.
//
// Run:  npx tsx tests/group-call-relay-first.smoke.mjs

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
function participant(id, framesWork = true) {
  const m = new SpaceCallManager(callbacks);
  // Node has no RTCRtpScriptTransform; the ends stand for browsers whose frame layer works.
  m.ownFramesWork = framesWork;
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
const restarts = (from, to) => wire.filter((w) => w.from === from && w.to === to && w.sdpType === "offer").length - 1;

console.log("\n── 5: no relay credentials (first: the credentials are kept once fetched) ──");
{
  turnOn = false;
  participant("aaaa-5");
  participant("bbbb-5");
  await managers.get("aaaa-5").createMeshOffer("bbbb-5");
  await settle();
  const a = line("aaaa-5", "bbbb-5");
  const b = line("bbbb-5", "aaaa-5");
  ok(a?.pc.config.iceTransportPolicy === "all" && b?.pc.config.iceTransportPolicy === "all", `5: all types from the start (${a?.pc.config.iceTransportPolicy}/${b?.pc.config.iceTransportPolicy})`);
  turnOn = true;
}

console.log("\n── 1+2: a new line starts relay-only and looks for its direct way ──");
{
  participant("aaaa-1");
  participant("bbbb-1");
  await managers.get("aaaa-1").createMeshOffer("bbbb-1");
  await settle();
  const a = line("aaaa-1", "bbbb-1");
  const b = line("bbbb-1", "aaaa-1");
  ok(a?.pc.config.iceTransportPolicy === "relay", `1: the offering end builds the line relay-only (${a?.pc.config.iceTransportPolicy})`);
  ok(b?.pc.config.iceTransportPolicy === "relay", `1: the answering end builds it relay-only (${b?.pc.config.iceTransportPolicy})`);
  b.pc.report("connected");
  a.pc.report("connected");
  await settle();
  ok(a.pc.policies.at(-1) === "all" && b.pc.policies.at(-1) === "all", `2: both ends take all types now (${a.pc.policies.join("→")} / ${b.pc.policies.join("→")})`);
  ok(restarts("aaaa-1", "bbbb-1") === 1 && /ice-restart/.test(a.pc.offers.at(-1)), `2: the offering end made one ICE restart (${restarts("aaaa-1", "bbbb-1")})`);
  ok(!wire.some((w) => w.from === "bbbb-1" && w.sdpType === "offer"), "2: the answering end made none");
  ok(line("bbbb-1", "aaaa-1") === b && b.pc.localDescription?.type === "answer" && /ice-restart/.test(b.pc.remoteDescription?.sdp ?? ""), "2: answered on the same connection");
  ok(a.pc.signalingState === "stable", `2: the offering end holds the answer (${a.pc.signalingState})`);
  a.pc.report("connected");
  await settle();
  ok(restarts("aaaa-1", "bbbb-1") === 1, "2: once per line — a second 'connected' makes no second restart");
}

console.log("\n── 3: the line runs direct already ──");
{
  nextRoute = { local: "host", remote: "srflx" };
  participant("aaaa-3");
  participant("bbbb-3");
  await connect("aaaa-3", "bbbb-3");
  ok(restarts("aaaa-3", "bbbb-3") === 0, "3: no restart on a direct line");
  nextRoute = { local: "relay", remote: "relay" };
}

console.log("\n── 4: a third person joins two who run direct ──");
{
  nextRoute = { local: "host", remote: "srflx" };
  participant("aaaa-4");
  participant("bbbb-4");
  const { a: ab, b: ba } = await connect("aaaa-4", "bbbb-4");
  const abBefore = { offers: ab.pc.offers.length, policies: ab.pc.policies.length };
  const baBefore = { offers: ba.pc.offers.length, policies: ba.pc.policies.length };
  nextRoute = { local: "relay", remote: "relay" };
  participant("cccc-4");
  const { a: ca, b: ac } = await connect("cccc-4", "aaaa-4");
  const { a: cb, b: bc } = await connect("cccc-4", "bbbb-4");
  ok(ca.pc.policies[0] === "relay" && cb.pc.policies[0] === "relay" && ac.pc.policies[0] === "relay" && bc.pc.policies[0] === "relay", "4: both of the joiner's lines start relay-only, on both ends");
  ok(restarts("cccc-4", "aaaa-4") === 1 && restarts("cccc-4", "bbbb-4") === 1, `4: each of his lines looks for its direct way on its own (${restarts("cccc-4", "aaaa-4")}/${restarts("cccc-4", "bbbb-4")})`);
  ok(ab.pc.offers.length === abBefore.offers && ab.pc.policies.length === abBefore.policies
    && ba.pc.offers.length === baBefore.offers && ba.pc.policies.length === baBefore.policies
    && line("aaaa-4", "bbbb-4") === ab && line("bbbb-4", "aaaa-4") === ba, "4: the A–B line stays untouched");
}

console.log("\n── 6: a line with a WebKitGTK end (no frame layer) ──");
{
  participant("aaaa-6", false);
  participant("bbbb-6");
  const { a, b } = await connect("aaaa-6", "bbbb-6");
  ok(a.plainFrames && b.plainFrames, `6: both ends run the line without the frame layer (${a.plainFrames}/${b.plainFrames})`);
  ok(a.pc.policies.length === 1 && a.pc.policies[0] === "relay", `6: the WebKitGTK end keeps its line's configuration (${a.pc.policies.join(" → ")})`);
  ok(b.pc.policies.at(-1) === "all", "6: the other end still takes all types");
  ok(restarts("aaaa-6", "bbbb-6") === 0 && restarts("bbbb-6", "aaaa-6") === -1, `6: no restart on it (${restarts("aaaa-6", "bbbb-6")})`);
  participant("cccc-6");
  const { a: ca } = await connect("cccc-6", "aaaa-6");
  ok(restarts("cccc-6", "aaaa-6") === 0 && ca.plainFrames, "6: nor when the WebKitGTK end answers");
  const ac = line("aaaa-6", "cccc-6");
  ok(ac.pc.policies.length === 1 && ac.pc.policies[0] === "relay", `6: the answering WebKitGTK end keeps its configuration too (${ac.pc.policies.join(" → ")})`);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ngroup-call-relay-first: all checks passed");
process.exit(0);
