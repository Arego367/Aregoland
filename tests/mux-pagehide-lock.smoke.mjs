// 3382bu — the signaling line gives its Web Lock back when the page goes
// (src/app/lib/signaling-mux.ts `suspendForPageHide`).
//
// THE FINDING (full check 3382, Playwright WebKit on the mac, probes 1–7): an
// account with contacts loaded once, but a reload — in fact ANY navigation of
// that tab, even to a static page without script — never rendered. The only
// difference to a fresh account was the held exclusive Web Lock
// „aregoland-signaling-line" (the mux holds it with a never-resolving promise
// for as long as there is a line). Releasing exactly that lock before
// navigating made the next page load in 5 s; closing only the sockets did not.
// So the mux now closes its line and resolves the hold on `pagehide`, and
// resumes on `pageshow` only for a page the browser kept (persisted).
//
// HOLDS (the real class, with WebSocket / navigator.locks / window stand-ins):
//   L1  with a room, the line asks for the lock and holds it; a socket opens
//   L2  pagehide → the hold is resolved (the lock is free) and the socket closed
//   L3  … and nothing re-opens the line or re-asks the lock while hidden
//       (wake, a new room) — no socket, no lock request
//   L4  pageshow with persisted=false changes nothing
//   L5  pageshow with persisted=true resumes: the lock is asked again and held,
//       a socket opens
//   L6  a mux without a lock name: pagehide closes the socket, no lock calls
//   L7  3536t: a pagehide whose page stayed (Android WebView around the
//       lock-screen call screen) — the document visible again resumes the
//       line
//
// Runs as:  npx tsx tests/mux-pagehide-lock.smoke.mjs

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// ── stand-ins ──────────────────────────────────────────────────────────────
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

// One holder per lock name, a queue behind it — enough for request/ifAvailable/signal.
const lockLog = [];
const held = new Map();
const locks = {
  request(name, opts, fn) {
    lockLog.push({ name, opts });
    if (opts.ifAvailable && held.has(name)) return Promise.resolve(fn(null));
    held.set(name, true);
    return Promise.resolve(fn({ name })).finally(() => held.delete(name));
  },
};
Object.defineProperty(globalThis, "navigator", { value: { locks, userAgent: "smoke" }, configurable: true });

const { openListening } = await import("../src/app/lib/listen-latch.ts");
openListening();
const { SignalingMux } = await import("../src/app/lib/signaling-mux.ts");

const room = { onSignal() {}, onLineDown() {} };
const pageTransition = (type, persisted) => { const e = new Event(type); e.persisted = persisted; win.dispatchEvent(e); };

// ── with a lock ────────────────────────────────────────────────────────────
{
  const mux = new SignalingMux({ lineLock: "aregoland-signaling-line" });
  mux.joinRoom("r1", room);
  await tick(5);
  ok(held.has("aregoland-signaling-line") && lockLog.length === 1, `L1 the line holds the lock (${lockLog.length} request)`);
  ok(sockets.length === 1 && !sockets[0].closed, `L1 … and a socket opened (${sockets.length})`);

  pageTransition("pagehide", false);
  await tick(5);
  ok(!held.has("aregoland-signaling-line"), "L2 pagehide: the lock is free");
  ok(sockets[0].closed === true, "L2 … and the socket is closed");

  const before = { sockets: sockets.length, requests: lockLog.length };
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  mux.joinRoom("r2", room);
  await tick(5);
  doc.visibilityState = "visible";
  ok(sockets.length === before.sockets && lockLog.length === before.requests, `L3 hidden: no new socket, no new lock request (${sockets.length}/${lockLog.length})`);

  pageTransition("pageshow", false);
  await tick(5);
  ok(sockets.length === before.sockets && !held.has("aregoland-signaling-line"), "L4 pageshow without persisted changes nothing");

  pageTransition("pageshow", true);
  await tick(5);
  ok(held.has("aregoland-signaling-line") && lockLog.length === before.requests + 1, `L5 pageshow persisted: the lock is held again (${lockLog.length})`);
  ok(sockets.length === before.sockets + 1 && !sockets.at(-1).closed, "L5 … and a socket opened again");
  mux.destroy();
  await tick(5);
}

// ── without a lock ─────────────────────────────────────────────────────────
{
  const startReq = lockLog.length;
  const mux = new SignalingMux({ lineLock: null });
  mux.joinRoom("r3", room);
  await tick(5);
  const s = sockets.at(-1);
  pageTransition("pagehide", false);
  await tick(5);
  ok(s.closed === true && lockLog.length === startReq, "L6 no lock name: pagehide closes the socket, no lock calls");
  mux.destroy();
}

// ── 3536t: pagehide, but the page stays and comes to the front ────────────
{
  const mux = new SignalingMux({ lineLock: "aregoland-signaling-line" });
  mux.joinRoom("r4", room);
  await tick(5);
  const s = sockets.at(-1);
  pageTransition("pagehide", false);
  await tick(5);
  ok(s.closed === true && !held.has("aregoland-signaling-line"), "L7 pagehide shut the line");
  const before = sockets.length;
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  await tick(5);
  ok(sockets.length === before + 1 && !sockets.at(-1).closed && held.has("aregoland-signaling-line"),
    `L7 the visible document resumes the line (${before} → ${sockets.length})`);
  mux.destroy();
}

console.log(`\nmux-pagehide-lock: ${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
