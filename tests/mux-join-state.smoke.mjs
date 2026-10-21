// 3489 — where the line stands in a room (src/app/lib/signaling-mux.ts `joinState`),
// read by the test mode's callee side: a reloaded page whose old instance still
// held the 1:1 seat was refused „full" and heard no call, while the old one rang.
//
// HOLDS (the real class, WebSocket / navigator.locks / window stand-ins):
//   J1  a room asked for, the line not open → „tritt bei" or „angemeldet, nicht drin"
//   J2  the server says `joined` → „drin"
//   J3  the server says `join_rejected` full → „abgelehnt (full)"
//   J4  a room never asked for → „nicht angemeldet"
//
// Runs as:  npx tsx tests/mux-join-state.smoke.mjs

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
class FakeWS {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
  send(d) { this.sent.push(d); }
  close() { this.readyState = 3; this.closed = true; }
}
globalThis.WebSocket = FakeWS;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "smoke" }, configurable: true });

const { openListening } = await import("../src/app/lib/listen-latch.ts");
openListening();
const { SignalingMux } = await import("../src/app/lib/signaling-mux.ts");

const room = { onSignal() {}, onLineDown() {} };
const mux = new SignalingMux({ lineLock: null });
mux.joinRoom("a:b", room);
mux.joinRoom("a:c", room);
await tick(5);
const before = mux.joinState("a:b");
ok(before === "tritt bei" || before === "angemeldet, nicht drin", `J1 asked for, not yet in (${before})`);

const ws = sockets.at(-1);
ws.readyState = 1;
ws.onopen?.();
await tick(5);
ws.onmessage?.({ data: JSON.stringify({ type: "joined", room: "a:b", peers: [] }) });
ws.onmessage?.({ data: JSON.stringify({ type: "join_rejected", room: "a:c", reason: "full" }) });
await tick(5);
ok(mux.joinState("a:b") === "drin", `J2 joined → drin (${mux.joinState("a:b")}) [core]`);
ok(mux.joinState("a:c") === "abgelehnt (full)", `J3 refused full → abgelehnt (full) (${mux.joinState("a:c")}) [core]`);
ok(mux.joinState("x:y") === "nicht angemeldet", `J4 never asked → nicht angemeldet (${mux.joinState("x:y")})`);
mux.destroy();

console.log(`\nmux-join-state: ${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
