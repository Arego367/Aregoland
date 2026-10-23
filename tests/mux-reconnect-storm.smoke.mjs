// 3630g — a dead line reconnects on its backoff, not on every room and wake.
//
// THE FINDING (diagnose #126, 20.10.): a cold start without network wrote
// `mux line close reconnect#1..#7` within one second while the rooms grew
// 1 → 8 — every room the start registered booted a socket past the backoff —
// and then series of `reconnect#1..#5` every ~30 s: every send and the heal
// tick woke the line and put the count back to 0.
//
// HOLDS (the real class; WebSocket / window / document stand-ins):
//   R1  rooms registered while a reconnect is planned open no socket of their own
//   R2  the planned reconnect opens ONE socket, which joins all rooms
//   R3  a wake still skips the wait (a socket at once) — but keeps the count
//   R4  a `joined` puts the count back to 0
//
// Counter-checks: the 3630g `reconnectTimer` line in `ensureLine` removed → R1;
// `this.reconnectAttempts = 0;` back into `wake` → R3.
//
// Runs as:  npx tsx tests/mux-reconnect-storm.smoke.mjs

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
    // The server issues the line's nonce before the joins go out.
    if (JSON.parse(d).type === "auth_challenge_request") {
      queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ type: "auth_challenge", nonce: "n1" }) })));
    }
  }
  close() { this.readyState = 3; this.closed = true; }
}
globalThis.WebSocket = FakeWS;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "smoke" }, configurable: true });

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Smoke", publicKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" } }));
const room = (i) => [ME, `b${i}`.padEnd(24, "0")].sort().join(":");

const { openListening } = await import("../src/app/lib/listen-latch.ts");
openListening();
const { SignalingMux } = await import("../src/app/lib/signaling-mux.ts");

const mux = new SignalingMux({ lineLock: null });
const fail = (ws) => { ws.readyState = 3; ws.onerror?.(); ws.onclose?.(); };

mux.joinRoom(room(1), { onSignal() {}, onLineDown() {} });
await tick(5);
ok(sockets.length === 1, `the first room opens the line (${sockets.length})`);
fail(sockets[0]);
for (let i = 2; i <= 8; i++) mux.joinRoom(room(i), { onSignal() {}, onLineDown() {} });
await tick(5);
ok(sockets.length === 1, `R1 seven rooms registered during the backoff open no socket (${sockets.length}) [core]`);

await tick(1_400); // the first backoff step: 1 s with jitter
ok(sockets.length === 2, `R2 the planned reconnect opens one socket (${sockets.length})`);
const ws2 = sockets[1];
ws2.readyState = 1;
ws2.onopen?.();
await tick(50);
const joins = ws2.sent.map((d) => JSON.parse(d)).filter((m) => m.type === "join").length;
ok(joins === 8, `R2 … which joins all eight rooms (${joins})`);

fail(ws2);
const before = mux.reconnectAttempts;
mux.wake();
await tick(5);
ok(sockets.length === 3, `R3 a wake skips the wait (${sockets.length})`);
ok(mux.reconnectAttempts === before, `R3 … and keeps the count (${before} → ${mux.reconnectAttempts}) [core]`);

const ws3 = sockets[2];
ws3.readyState = 1;
ws3.onopen?.();
ws3.onmessage?.({ data: JSON.stringify({ type: "joined", room: room(1), peers: 1 }) });
await tick(5);
ok(mux.reconnectAttempts === 0, `R4 a joined puts the count back to 0 (${mux.reconnectAttempts})`);
mux.destroy();

console.log(`\nmux-reconnect-storm: ${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
