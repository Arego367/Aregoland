// 3309 — a relayed introduction (`id_relay`) that reaches the initiator before
// its answer handler set the ECDH `sessionKey` is held, not dropped: at most
// MAX_PENDING_ID_RELAY (4) per line, replayed in arrival order once the key
// stands, and cleared when the line is torn down. A frame that fails to unseal
// does not stop the rest of the replay.
//
// Driven on the real P2PManager.handleSignal with a fake RTCPeerConnection and
// a real ECDH answer; unsealing and processing are recorded.
//
// Runs as:  npx tsx tests/id-relay-pending.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

store.set("aregoland_identity", JSON.stringify({ deviceId: "aa11bb22cc33", displayName: "Aras" }));

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { generateEphemeralKeyPair, exportECDHPublicKey } = await import("../src/app/lib/p2p-crypto.ts");

let failed = 0;
const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };

const m = new P2PManager();
const processed = [];
m.ensureSignalSessionLoaded = async () => {}; // no Signal session on this line
m.sendIdHandshake = async () => {};
m.flushPendingIce = async () => {};
m.decryptForConn = async (_c, payload) => {
  if (payload === "broken") throw new Error("unseal failed");
  return { text: payload, innerMsg: { t: "id" } };
};
m.processIdFrame = async (_c, text) => { processed.push(text); };

/** An initiator line with its offer out and no key yet. */
async function initiatorLine() {
  const ephKP = await generateEphemeralKeyPair();
  return {
    roomId: "room-3309",
    _ephKP: ephKP,
    sessionKey: null,
    pc: { signalingState: "have-local-offer", setRemoteDescription: async () => {}, close() {} },
  };
}
const relay = (c, payload) => m.handleSignal(c, { type: "id_relay", payload });
const answer = async (c) => {
  const peer = await generateEphemeralKeyPair();
  await m.handleSignal(c, { type: "answer", sdp: "v=0", ek: await exportECDHPublicKey(peer.publicKey) });
};

// 1. Before the key: held, capped at 4, nothing processed.
{
  const c = await initiatorLine();
  for (const p of ["r1", "r2", "r3", "r4", "r5", "r6"]) await relay(c, p);
  ok("no introduction processed while the key is missing", processed.length === 0);
  ok("held frames capped at 4", c.pendingIdRelay?.length === 4);
  ok("the first four are the ones held", JSON.stringify(c.pendingIdRelay) === JSON.stringify(["r1", "r2", "r3", "r4"]));

  // 2. The answer sets the key → replayed in order, queue emptied.
  await answer(c);
  ok("answer set the session key", !!c.sessionKey);
  ok("held introductions replayed in arrival order", JSON.stringify(processed) === JSON.stringify(["r1", "r2", "r3", "r4"]));
  ok("queue empty after the replay", c.pendingIdRelay?.length === 0);

  // 3. With the key standing, a frame goes straight through.
  processed.length = 0;
  await relay(c, "r7");
  ok("frame after the key is processed at once", JSON.stringify(processed) === JSON.stringify(["r7"]));
  ok("nothing held once the key stands", c.pendingIdRelay?.length === 0);
}

// 4. A frame that fails to unseal does not stop the replay.
{
  processed.length = 0;
  const c = await initiatorLine();
  for (const p of ["a", "broken", "b"]) await relay(c, p);
  await answer(c);
  ok("a broken frame is dropped, the rest still replayed", JSON.stringify(processed) === JSON.stringify(["a", "b"]));
}

// 5. Teardown drops what was held for the old handshake.
{
  processed.length = 0;
  const c = await initiatorLine();
  await relay(c, "old");
  m.teardownPeer(c);
  ok("teardown clears the held introductions", c.pendingIdRelay?.length === 0);
  c._ephKP = await generateEphemeralKeyPair();
  c.pc = { signalingState: "have-local-offer", setRemoteDescription: async () => {}, close() {} };
  await answer(c);
  ok("nothing from the old handshake replayed on the next key", processed.length === 0);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nid-relay-pending: all checks green");
process.exit(0);
