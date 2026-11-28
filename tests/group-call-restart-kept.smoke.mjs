// Task 5421 — a group call's line whose renegotiation fails on an offer from
// the SAME connection over there (its direct-way restart, 5286) is kept.
// Before, the answering end closed the running line and built a fresh one,
// answering on it; the other end dropped that answer (it waits for one on its
// own line) — the call stood without sound: WebKit pairs red since 5286
// („Leitung nicht verbunden (new)", grosseltern/kind2/safari-mac, 27.–28.11).
//
// Checked:
//   1. sameRemoteCertificate: the same fingerprints yes; another, none, no remote description no.
//   2. the answering end refuses the restart offer: its line stays (same
//      connection, not closed, no new connection), back in 'stable', and the
//      trail says „Nachverhandlung gescheitert, Leitung bleibt".
//   3. an offer from a FRESH connection over there (new certificate) that
//      fails still replaces the line, as before.
//
// Counter-check (tests/mutants/tests/group-call-restart-kept.smoke.mjs.patch):
// drop the `sameRemoteCertificate` keep in space-call-manager.ts → 2 goes red.
//
// Run:  npx tsx tests/group-call-restart-kept.smoke.mjs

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
let pcSeq = 0;
/** 5421: the answering end refuses an ICE-restart offer (as WebKit pairs did). */
let refuseRestart = false;
const allPcs = [];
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
    allPcs.push(this);
    this.print = `sha-256 AA:${++pcSeq}`;
  }
  getConfiguration() { return { ...this.config }; }
  setConfiguration(c) { this.config = { ...c }; this.policies.push(c.iceTransportPolicy); }
  addTrack() {}
  addTransceiver() {}
  addEventListener() {}
  removeEventListener() {}
  async createOffer(opts) { const o = { type: "offer", sdp: `v=0\r\na=fingerprint:${this.print}\r\nm=audio offer#${++sdpSeq}${opts?.iceRestart ? " ice-restart" : ""}\r\n` }; this.offers.push(o.sdp); return o; }
  async createAnswer() { return { type: "answer", sdp: `v=0\r\na=fingerprint:${this.print}\r\nm=audio answer#${++sdpSeq}\r\n` }; }
  async setLocalDescription(d) {
    if (d.type === "rollback") { this.signalingState = "stable"; return; }
    this.localDescription = d;
    this.signalingState = d.type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d) {
    if (d.type === "rollback") { this.signalingState = "stable"; return; }
    if (refuseRestart && d.type === "offer" && /ice-restart/.test(d.sdp) && this.remoteDescription) {
      const e = new Error("Failed to set remote offer sdp"); e.name = "InvalidAccessError"; throw e;
    }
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
const { SpaceCallManager, sameRemoteCertificate } = await import("../src/app/lib/space-call-manager.ts");
const { houseSdpFrame } = await import("../src/app/lib/p2p-signal.ts");
const { callDiagnosticsTrail, setCallDiagnosticsEnabled } = await import("../src/app/lib/call-diagnostics.ts");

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
  // Node has no RTCRtpScriptTransform; the ends stand for browsers whose frame
  // layer works (a line without it makes no restart, 5436).
  m.ownFramesWork = true;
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

console.log("\n── 1: the same connection over there ──");
{
  const s = (p) => `v=0\r\na=fingerprint:sha-256 ${p}\r\nm=audio\r\n`;
  ok(sameRemoteCertificate(s("AB:01"), s("ab:01")), "1: same fingerprint → same connection");
  ok(!sameRemoteCertificate(s("AB:02"), s("AB:01")), "1: another fingerprint → not the same");
  ok(!sameRemoteCertificate(s("AB:01"), null), "1: no remote description → not the same");
  ok(!sameRemoteCertificate("v=0\r\nm=audio\r\n", "v=0\r\nm=audio\r\n"), "1: no fingerprints → not the same");
}

console.log("\n── 2: the restart offer is refused — the line stays ──");
{
  setCallDiagnosticsEnabled(true);
  const since = Date.now() - 1;
  refuseRestart = true;
  participant("aaaa-2");
  participant("bbbb-2");
  await managers.get("aaaa-2").createMeshOffer("bbbb-2");
  await settle();
  const a = line("aaaa-2", "bbbb-2");
  const b = line("bbbb-2", "aaaa-2");
  const pcsBefore = allPcs.length;
  b.pc.report("connected");
  a.pc.report("connected");
  await settle();
  ok(/ice-restart/.test(a.pc.offers.at(-1) ?? ""), "2: the offering end sent its restart");
  ok(line("bbbb-2", "aaaa-2") === b && !b.pc.closed, "2: the answering end keeps its running line");
  ok(allPcs.length === pcsBefore, `2: no fresh connection built (${allPcs.length - pcsBefore})`);
  ok(b.pc.signalingState === "stable", `2: the kept line is back in stable (${b.pc.signalingState})`);
  const trail = callDiagnosticsTrail(since);
  ok(/Nachverhandlung gescheitert, Leitung bleibt/.test(trail), "2: the trail says the line stays");
  refuseRestart = false;
}

console.log("\n── 3: a fresh connection over there still replaces the line ──");
{
  participant("aaaa-3");
  participant("bbbb-3");
  await connect("aaaa-3", "bbbb-3");
  const b = line("bbbb-3", "aaaa-3");
  // The other end restarted: a fresh connection with its own certificate, whose offer this line cannot take.
  const fresh = new FakePC({});
  const offer = await fresh.createOffer({ iceRestart: true });
  refuseRestart = true;
  const m = managers.get("aaaa-3");
  m.wsSend(houseSdpFrame(m.spaceId, "bbbb-3", "offer", await m.sealOutgoing(offer.sdp)));
  await settle();
  ok(b.pc.closed && line("bbbb-3", "aaaa-3") && line("bbbb-3", "aaaa-3") !== b, "3: the old line is replaced by a fresh one");
  refuseRestart = false;
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ngroup-call-restart-kept: all checks passed");
process.exit(0);
