// 3425 (step b) — a 1:1 line without WebRTC runs over the live server relay.
//
// Driven on the real P2PManager with a fake signaling line (the mux) and the
// sealing stubbed (the relay carries what `encryptForConn` returns, unread):
//
//   1. No WebRTC on this side: `startWebRTC` builds no peer connection, says
//      hello in the pair room, binds the relay line, the line is 'connected'
//      and the introduction goes out over it.
//   2. A frame sent on the line leaves as `chat_relay` with its own ack; a
//      relayed frame from the other side reaches the same handler as the data
//      channel's (here: the chat message callback). Binary frames round-trip.
//   3. The other side's hello switches a WebRTC-capable side to the relay —
//      no peer connection, no offer; a second hello keeps the open line.
//   4. Frames that come before the relay line stands are held and replayed.
//   5. `no_peer` closes the line: 'waiting', no reconnect ladder.
//   6. Files go over a relay line up to RELAY_FILE_MAX_BYTES (5 MiB), in their
//      usual chunks; a larger one is refused before its first chunk and the
//      refusal is announced (FILE_REFUSED_EVENT, reason relay_too_large).
//   7. The delivery diagnostic names the way: „über Server-Relay".
//   8. RelayChannel alone: pacing below the server's bucket, `rate_limit`
//      resend, oversize refused at send, closed line throws.
//   9. `new RTCPeerConnection` throwing (WebRTC off) → relay instead of an
//      unhandled rejection.
//
// Runs as:  npx tsx tests/chat-relay-line.smoke.mjs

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

const ME = "AC-AAAA-1111-2222-3333-4444-5555";
const PEER = "AC-CCCC-1111-2222-3333-4444-7777";
const ROOM = [ME, PEER].sort().join(":");
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC", x: "main" } }));

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const relayMod = await import("../src/app/lib/relay-channel.ts");
const { RelayChannel, RELAY_HELLO, RELAY_FRAME_MAX_CHARS, setWebrtcAvailableForTest, encodeRelayPayload, decodeRelayPayload } = relayMod;
const diag = await import("../src/app/lib/delivery-diag.ts");

let failed = 0;
const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

let pcBuilt = 0;
let pcThrows = false;
globalThis.RTCPeerConnection = class {
  constructor() { if (pcThrows) throw new Error("WebRTC disabled"); pcBuilt++; }
  close() {}
  createDataChannel() { return { send() {}, close() {} }; }
  async createOffer() { return { sdp: "v=0" }; }
  async setLocalDescription() {}
};

function manager() {
  const m = new P2PManager();
  const sent = [];
  m.mux = {
    isRoomJoined: () => true,
    sendToRoom: (room, frame) => { sent.push({ room, ...frame }); return true; },
  };
  m.ensureSignalSessionLoaded = async (c) => { c.signalSession ??= { fake: true }; };
  m.encryptForConn = async (_c, text) => text;
  m.encryptForRelay = async (_c, text) => text;
  m.decryptForConn = async (_c, raw) => ({ text: typeof raw === "string" ? raw : `bin:${new Uint8Array(raw).join(",")}`, innerMsg: { t: "sig" } });
  m.chatFailClosed = async () => false;
  const ids = [];
  m.sendIdHandshake = async (c) => { ids.push(c.channel?.label ?? "dc"); };
  const statuses = [];
  m.statusCb = (room, s) => statuses.push(s);
  const messages = [];
  m.messageCb = (room, msg) => messages.push(msg.text);
  return { m, sent, ids, statuses, messages };
}
function conn(m) {
  const c = { roomId: ROOM, pc: null, channel: null, sessionKey: null, signalSession: null, status: "waiting", error: null,
    identityPayload: JSON.stringify({ deviceId: ME }), destroyed: false, renegotiateAttempts: 0 };
  m.conns.set(ROOM, c);
  return c;
}
const relayFrames = (sent) => sent.filter((f) => f.type === "chat_relay" && f.payload !== RELAY_HELLO);

// 1 + 2.
{
  setWebrtcAvailableForTest(false);
  const { m, sent, ids, statuses, messages } = manager();
  const c = conn(m);
  await m.startWebRTC(c, true);
  ok("1: no peer connection built without WebRTC", pcBuilt === 0 && c.pc === null);
  ok("1: hello said in the pair room", sent.some((f) => f.type === "chat_relay" && f.payload === RELAY_HELLO && f.room === ROOM));
  ok("1: the relay line is the channel, open", c.relayLine && c.channel === c.relayLine && c.channel.readyState === "open");
  ok("1: the line is 'connected'", c.status === "connected" && statuses.includes("connected"));
  ok("1: the introduction went over the relay line", ids.includes("relay"));

  ok("2: a send on the line succeeds", (await m.sendEdit(ROOM, "m1", "neu")) === true);
  const out = relayFrames(sent);
  ok("2: it leaves as chat_relay with its own ack", out.length === 1 && /^r\d+$/.test(out[0].ack) && out[0].payload.startsWith("s"));
  ok("2: the server's yes settles it", (c.relayLine.settle({ handedOver: true, ack: out[0].ack }), c.relayLine.readyState === "open"));
  await m.handleSignal(c, { type: "chat_relay", room: ROOM, payload: encodeRelayPayload("hallo über den Server") });
  await tick();
  ok("2: a relayed frame reaches the chat handler", messages.includes("hallo über den Server"));
  await m.handleSignal(c, { type: "chat_relay", room: ROOM, payload: encodeRelayPayload(new Uint8Array([1, 2, 250])) });
  await tick();
  ok("2: a binary frame round-trips as an ArrayBuffer", messages.includes("bin:1,2,250"));

  // 6.
  const MiB = 1024 * 1024;
  ok("6: a file up to the bound goes on a relay line", m.relayRefusesFile(c, 5 * MiB) === false);
  ok("6: a file above the bound is refused on a relay line", m.relayRefusesFile(c, 5 * MiB + 1) === true);
  ok("6: counter-probe: every size on a data channel", m.relayRefusesFile({ relayLine: undefined, channel: { readyState: "open" } }, 50 * MiB) === false);
  const before = relayFrames(sent).length;
  await m.streamFileChunks(c, new Blob(["x".repeat(20_000)]), 2, 0, "file", (idx, data) => JSON.stringify({ _t: "file_chunk", idx, data }));
  await tick(50);
  ok("6: a small file's chunks go over the relay", relayFrames(sent).length === before + 2);
  let refusedStream = false;
  try { await m.streamFileChunks(c, { size: 6 * MiB }, 500, 0, "file", () => "chunk"); } catch (e) { refusedStream = String(e?.message) === "relay_file_too_large"; }
  ok("6: a stream above the bound refuses before its first chunk", refusedStream && relayFrames(sent).length === before + 2);
  const events = [];
  const keepDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (ev) => { events.push(ev); return true; };
  m.refuseOverRelay(ROOM, "big-1", 6 * MiB);
  globalThis.dispatchEvent = keepDispatch;
  ok("6: the refusal is announced for that file (sender's entry ends)",
    events.length === 1 && events[0].type === "aregoland-file-refused" && events[0].detail?.msgId === "big-1" && events[0].detail?.reason === "relay_too_large");

  // 6: the hook ends that one file's trying (cut from use-inbox-listener).
  {
    const R = await import("./harness/source-reader.mjs");
    const HOOK = "src/app/hooks/use-inbox-listener.ts";
    const handler = R.cut(HOOK, (n) => n.parent?.name?.escapedText === "onFileRefused" && n.parent.initializer === n);
    ok("6 stage: the file-refused handler is cut out of the hook", !!handler.node);
    const log = [];
    const run = R.drive(handler.text, { endPendingFileTrying: R.spy("endPendingFileTrying", async () => {}, log) }, { log, name: HOOK });
    run.value({ detail: { roomId: ROOM, msgId: "big-1", reason: "relay_too_large" } });
    const calls = log.filter((e) => e.call && e.name === "endPendingFileTrying");
    ok("6: the hook ends trying for exactly that file in that room", calls.length === 1 && calls[0].args[0] === ROOM && calls[0].args[1] === "big-1");
    log.length = 0;
    run.value({ detail: { roomId: ROOM } });
    ok("6: counter-probe: without a msgId nothing ends", !log.some((e) => e.call && e.name === "endPendingFileTrying"));
  }

  // 7.
  ok("7: the diagnostic names the server relay", diag.routeText({ measurable: true, line: true, ice: null, pair: null, error: null, serverRelay: true }).includes("über Server-Relay"));
  ok("7: counter-probe: a data-channel line without a pair does not", !diag.routeText({ measurable: true, line: true, ice: "connected", pair: null, error: null }).includes("Server-Relay"));

  // 5.
  const renegotiate = [];
  m.scheduleRenegotiate = () => renegotiate.push(1);
  await m.sendEdit(ROOM, "m2", "noch mal");
  const last = relayFrames(sent).at(-1);
  c.relayLine.settle({ handedOver: false, reason: "no_peer", ack: last.ack });
  await tick();
  ok("5: no_peer closes the line", c.channel.readyState === "closed");
  ok("5: the line waits", c.status === "waiting");
  ok("5: no reconnect ladder into an empty room", renegotiate.length === 0);
  ok("5: a send now fails (stays parked)", (await m.sendEdit(ROOM, "m3", "x")) === false);
}

// 3 + 4.
{
  setWebrtcAvailableForTest(true);
  pcBuilt = 0;
  const { m, sent, messages } = manager();
  const c = conn(m);
  // 4: a frame before the hello and before any line.
  const early = m.handleSignal(c, { type: "chat_relay", room: ROOM, payload: encodeRelayPayload("früh") });
  await early;
  await tick();
  ok("4: a frame before the line switched this room to the relay", c.peerRelayOnly === true && c.channel === c.relayLine);
  ok("4: and was replayed once the line stood", messages.includes("früh"));
  ok("3: no peer connection built for a relay-only peer", pcBuilt === 0 && !sent.some((f) => f.type === "offer"));
  const line = c.relayLine;
  await m.handleSignal(c, { type: "chat_relay", room: ROOM, payload: RELAY_HELLO });
  ok("3: a second hello keeps the open line", c.relayLine === line && line.readyState === "open");
  // A later start (peer joined again) stays on the relay.
  m.teardownPeer(c);
  await m.startWebRTC(c, true);
  ok("3: a later start of this room stays on the relay", pcBuilt === 0 && c.channel === c.relayLine && c.relayLine.readyState === "open");
}

// 3b: hello on a fresh WebRTC-capable line.
{
  setWebrtcAvailableForTest(true);
  pcBuilt = 0;
  const { m, sent } = manager();
  const c = conn(m);
  await m.handleSignal(c, { type: "chat_relay", room: ROOM, payload: RELAY_HELLO });
  ok("3: the hello switches a WebRTC side to the relay", c.peerRelayOnly === true && c.channel === c.relayLine && pcBuilt === 0);
  ok("3: and it answers with its own hello", sent.some((f) => f.payload === RELAY_HELLO));
}

// 9.
{
  setWebrtcAvailableForTest(true);
  pcThrows = true;
  const { m } = manager();
  const c = conn(m);
  let threw = false;
  try { await m.startWebRTC(c, true); } catch { threw = true; }
  ok("9: a throwing RTCPeerConnection does not reject", !threw);
  ok("9: the line goes over the relay instead", c.channel === c.relayLine && c.relayLine?.readyState === "open");
  ok("9: and the runtime counts as one without WebRTC", relayMod.webrtcAvailable() === false);
  pcThrows = false;
}

// 8.
{
  let now = 1_000_000;
  const out = [];
  const ch = new RelayChannel((payload, ack) => { out.push({ payload, ack }); return true; }, () => now);
  ch.open();
  for (let i = 0; i < 100; i++) ch.send(`f${i}`);
  ok("8: a burst of 100 goes out paced — 40 at once", out.length === 40);
  ok("8: the rest waits as bufferedAmount", ch.bufferedAmount > 0);
  now += 1000;
  await tick(1100);
  ok("8: about 15 a second after that", out.length >= 50 && out.length <= 60);
  const first = out[0];
  ch.settle({ handedOver: false, reason: "rate_limit", ack: first.ack });
  now += 1500;
  await tick(1100);
  ok("8: a rate_limit frame goes again", out.filter((f) => f.payload === first.payload).length === 2);
  let big = false;
  try { ch.send("x".repeat(RELAY_FRAME_MAX_CHARS)); } catch { big = true; }
  ok("8: oversize refused at send", big);
  ok("8: hello and malformed decode to null", decodeRelayPayload(RELAY_HELLO) === null && decodeRelayPayload("zzz") === null);
  ch.close();
  let closedThrows = false;
  try { ch.send("y"); } catch { closedThrows = true; }
  ok("8: a closed line throws on send", closedThrows);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nchat-relay-line: all checks green");
process.exit(0);
