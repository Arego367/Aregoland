// Task 5395 — freund sent edge-laptop 0 B in a group call („sendet nichts
// (0 B) [aus q3 v1 sr]", 27.11) while one encrypt worker stood on its line;
// nothing said whether that worker ever saw a frame. The worker now tells the
// page what its sender transform did, and the media check's send state names
// it right after `v<n>`.
//
// Checked:
//   1. The worker (e2ee-worker.ts, loaded with a stand-in `self`): `run` when
//      its encrypt transform starts, `nokey` for a frame dropped without a key,
//      `sent` once a frame goes out with the key — each told once.
//   2. The marks: sent → none, error → `!`, nothing told → `-`, run → `0`,
//      nokey → `k-`.
//   3. `peerAudioSendState` puts the mark of the audio sender's worker after
//      `v<n>`; a line without a frame layer (`ohneFS`) carries none.
//      6028: a line not connected leads with „ice <state>: lokal …, fern … | ".
//
//   4. 5705: the worker says `ready` once its handlers stand (last line of the
//      module), and `frameWorkerReady` resolves true on it — false when the
//      worker fails or stays silent; the page sets a transform only after it
//      (a transform set while the worker's chunk loads loses its event: freund
//      sent 0 B with „[aus q2 v1- sr]" right after a build switch, 2.12).
//
// Counter-check (tests/mutants/tests/encrypt-worker-state.smoke.mjs.patch):
// the worker no longer tells `nokey` → 1 goes red.
//
// Run:  npx tsx tests/encrypt-worker-state.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

console.log("\n── 1: the worker tells ──");
{
  const told = [];
  const listeners = [];
  globalThis.self = {
    postMessage: (m) => told.push(m),
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
  };
  await import("../src/app/lib/e2ee-worker.ts");
  ok(told.length === 1 && told[0].type === "ready" && typeof self.onrtctransform === "function", `5705: ready once the handlers stand: ${JSON.stringify(told)}`);
  told.length = 0;
  const out = [];
  const feed = new TransformStream();
  const writer = feed.writable.getWriter();
  self.onrtctransform({
    transformer: {
      readable: feed.readable,
      writable: new WritableStream({ write: (f) => { out.push(f); } }),
      options: { operation: "encrypt" },
    },
  });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  await settle();
  ok(told.length === 1 && told[0].state === "run", `the transform started: ${JSON.stringify(told)}`);
  await writer.write({ data: new Uint8Array([1, 2, 3]).buffer });
  await writer.write({ data: new Uint8Array([4, 5, 6]).buffer });
  await settle();
  ok(out.length === 0, "no key: the frames are dropped");
  ok(told.length === 2 && told[1].state === "nokey", `a dropped frame is told once: ${JSON.stringify(told)}`);
  for (const fn of listeners) await fn({ data: { type: "setKey", keyData: crypto.getRandomValues(new Uint8Array(32)) } });
  await settle();
  await writer.write({ data: new Uint8Array([7, 8, 9]).buffer });
  await writer.write({ data: new Uint8Array([7, 8, 9]).buffer });
  await settle();
  ok(out.length === 2, "with the key the frames go out");
  ok(told.length === 3 && told[2].state === "sent", `a sent frame is told once: ${JSON.stringify(told)}`);
}

// The page side needs a browser-ish world.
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
await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { SpaceCallManager, encryptWorkerMark, frameWorkerReady } = await import("../src/app/lib/space-call-manager.ts");

console.log("\n── 2: the marks ──");
ok(encryptWorkerMark("sent") === "", "sent: no mark");
ok(encryptWorkerMark("error") === "!", "error: !");
ok(encryptWorkerMark(undefined) === "-", "nothing told: -");
ok(encryptWorkerMark("run") === "0", "started, no frame: 0");
ok(encryptWorkerMark("nokey") === "k-", "dropped for no key: k-");

console.log("\n── 3: the send state ──");
{
  const noop = () => {};
  const m = new SpaceCallManager(new Proxy({}, { get: () => noop }));
  const sender = { track: { kind: "audio", readyState: "live", muted: false, enabled: false } };
  const pc = {
    getTransceivers: () => [{ sender, receiver: { track: null }, currentDirection: "sendrecv", direction: "sendrecv" }],
    getStats: async () => new Map([["M", { type: "media-source", kind: "audio", totalSamplesDuration: 3.2 }]]),
  };
  const worker = {};
  const peer = { deviceId: "freund-1", pc, encryptWorkers: [worker], decryptWorkers: [], plainFrames: false };
  m.meshPeers.set("freund-1", peer);
  m.encryptWorkerOf.set(sender, worker);
  ok(await m.peerAudioSendState("freund-1") === "aus q3 v1- sr", `nothing told: ${await m.peerAudioSendState("freund-1")}`);
  m.encryptWorkerState.set(worker, "nokey");
  ok(await m.peerAudioSendState("freund-1") === "aus q3 v1k- sr", `no key: ${await m.peerAudioSendState("freund-1")}`);
  m.encryptWorkerState.set(worker, "sent");
  ok(await m.peerAudioSendState("freund-1") === "aus q3 v1 sr", `sent: ${await m.peerAudioSendState("freund-1")}`);
  peer.plainFrames = true;
  m.encryptWorkerState.set(worker, "error");
  ok(await m.peerAudioSendState("freund-1") === "aus q3 ohneFS sr", `without the frame layer no mark: ${await m.peerAudioSendState("freund-1")}`);
  // 6028: a line that never connected leads with its ICE state and candidates.
  pc.connectionState = "connected";
  ok(await m.peerAudioSendState("freund-1") === "aus q3 ohneFS sr", `connected: no ICE part: ${await m.peerAudioSendState("freund-1")}`);
  pc.connectionState = "connecting";
  pc.iceConnectionState = "checking";
  pc.getStats = async () => new Map([
    ["M", { type: "media-source", kind: "audio", totalSamplesDuration: 3.2 }],
    ["R1", { id: "R1", type: "remote-candidate", candidateType: "relay" }],
    ["R2", { id: "R2", type: "remote-candidate", candidateType: "relay" }],
  ]);
  const st = await m.peerAudioSendState("freund-1");
  ok(st === "ice checking: lokal keine, fern relay 2 | aus q3 ohneFS sr", `not connected: ICE first: ${st}`);
}

console.log("\n── 4: ready before the transform ──");
{
  const fakeWorker = () => {
    const t = new EventTarget();
    return t;
  };
  const w1 = fakeWorker();
  const p1 = frameWorkerReady(w1, 200);
  w1.dispatchEvent(Object.assign(new Event("message"), { data: { type: "state", state: "run" } }));
  w1.dispatchEvent(Object.assign(new Event("message"), { data: { type: "ready" } }));
  ok(await p1 === true, "ready: true");
  const w2 = fakeWorker();
  const p2 = frameWorkerReady(w2, 200);
  w2.dispatchEvent(new Event("error"));
  ok(await p2 === false, "worker failed: false");
  const t0 = Date.now();
  ok(await frameWorkerReady(fakeWorker(), 50) === false && Date.now() - t0 >= 45, "silent worker: false after the wait");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nencrypt-worker-state: all checks passed");
process.exit(0);
