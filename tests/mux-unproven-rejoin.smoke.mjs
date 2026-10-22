// 3536e — a room refused for a missing proof joins again on an occasion.
//
// THE FINDING (diagnose #106, 21.10.2026): a call woke a locked phone. The
// Android key is made with `setUnlockedDeviceRequired`, so nothing could be
// signed: all four pair rooms went out without a proof, the server answered
// `proof_required`, the one fresh signature (1378) failed the same way, and the
// rooms stayed without a line for the rest of that line's life.
//
// HOLDS (the real class; WebSocket / window / document stand-ins, an identity
// whose key cannot sign — the locked phone):
//   U1  after the 1378 re-sign is refused too, nothing more goes out by itself
//       (no timer loop);
//   U2  the shell's unlock sends the room's join again;
//   U3  the app in front does the same, once per occasion — the second refusal
//       on that round waits for the next occasion;
//   U4  a room that joined is left alone by the next occasion.
//
// Runs as:  npx tsx tests/mux-unproven-rejoin.smoke.mjs

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const win = new EventTarget();
const doc = new EventTarget();
doc.visibilityState = "visible";
doc.documentElement = { lang: "de", setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} } };
globalThis.window = win;
globalThis.document = doc;
globalThis.location = new URL("https://app.aregoland.eu/");
win.location = globalThis.location;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; }, clear: () => store.clear() };

const sockets = [];
class FakeWS extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
  send(d) {
    this.sent.push(d);
    // The server issues the line's nonce; the proof then fails at the key.
    if (JSON.parse(d).type === "auth_challenge_request") {
      queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ type: "auth_challenge", nonce: "n1" }) })));
    }
  }
  close() { this.readyState = 3; this.closed = true; }
}
globalThis.WebSocket = FakeWS;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "smoke" }, configurable: true });

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
const PEER = "b2b2b2b2b2b2b2b2b2b2b2b2";
const ROOM = [ME, PEER].sort().join(":");
// A software identity without its private key: signing throws — what a locked keystore does.
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Smoke", publicKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" } }));

const { openListening } = await import("../src/app/lib/listen-latch.ts");
openListening();
const { SignalingMux } = await import("../src/app/lib/signaling-mux.ts");

const mux = new SignalingMux({ lineLock: null });
mux.joinRoom(ROOM, { onSignal() {}, onLineDown() {} });
await tick(5);
const ws = sockets.at(-1);
ws.readyState = 1;
ws.onopen?.();
await tick(30);
const joins = () => ws.sent.map((d) => JSON.parse(d)).filter((m) => m.type === "join" && m.roomId === ROOM).length;
const refuse = async () => {
  ws.onmessage?.({ data: JSON.stringify({ type: "join_rejected", room: ROOM, reason: "proof_required" }) });
  await tick(30);
};
ok(joins() === 1, `the wave sends the room's join (${joins()})`);
await refuse(); // → the 1378 re-sign
ok(joins() === 2, `the first refusal re-signs once (${joins()})`);
await refuse(); // → given up on this round
await tick(200);
ok(joins() === 2, `U1 refused again: nothing more by itself (${joins()}) [core]`);

win.dispatchEvent(new Event("aregolandnative:user-unlocked"));
await tick(30);
ok(joins() === 3, `U2 the unlock joins again (${joins()}) [core]`);
await refuse(); // the occasion's own re-sign
await refuse();
const afterUnlock = joins();
doc.dispatchEvent(new Event("visibilitychange"));
await tick(30);
ok(joins() === afterUnlock + 1, `U3 the app in front joins again, once (${afterUnlock} → ${joins()})`);

ws.onmessage?.({ data: JSON.stringify({ type: "joined", room: ROOM, peers: 1 }) });
await tick(5);
const joined = joins();
win.dispatchEvent(new Event("aregolandnative:user-unlocked"));
await tick(30);
ok(joins() === joined, `U4 a joined room is left alone (${joins()})`);
mux.destroy();

console.log(`\nmux-unproven-rejoin: ${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
