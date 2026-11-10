// 3362 — a line that drops every few seconds must not undo the resend let-up.
//
// THE FINDING (support #22, 17.10.): „pending flushed (text) room=… n=1" every
// 5-60 s for seven minutes on the same room, between „text queued (peer
// offline)". The flush spaces each waiting text by its unacknowledged runs
// (2042: 15 s doubling up to 5 min) — but a closing channel forgot every send
// of the last 15 s in its room (2943dl), the let-up ones too. On a line that
// drops every few seconds the same text went out again on each reconnect and
// burnt the cap of eight runs in minutes.
//
// WHAT THIS RUN ASSERTS:
//   1  a FIRST send (no unacknowledged run before) is still forgotten by the
//      close of its line — both throttles (2943dl stays).
//   2  a RESEND whose spacing had let up keeps it across the close — the
//      packet mark and the resend door's record.
//   3  through the real resend door: a queue resend with two runs before is
//      „not-due" right after a close, and due again after its spacing.
//   4  a mark set again as a first send (counter back at 0) is forgotten again.
//
// Runs as:  npx tsx tests/line-flap-resend-letup.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", onLine: true }, configurable: true });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { markPacketSent, packetKey, wasRecentlySent, forgetFreshSendsOfClosedLine } =
  await import("../src/app/lib/contact-delivery.ts");
const { noteDoorSend, resendNotDue, resendSpacingMs } = await import("../src/app/lib/resend-spacing.ts");
const { resendFromQueue } = await import("../src/app/lib/delivery-resend.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`ok: ${msg}`); else { failed++; console.error(`FAIL: ${msg}`); } };

const ROOM = "room-flap-0001";

// ── 1: a first send is forgotten by the close ──────────────────────────────
{
  const k = packetKey(ROOM, "msg", "m-first");
  markPacketSent(k, 0);
  noteDoorSend("message", ROOM, "m-first", Date.now(), 0);
  forgetFreshSendsOfClosedLine(ROOM);
  ok(!wasRecentlySent(k, 0), "1 a first send is due again after the close (packet mark)");
  ok(!resendNotDue("message", ROOM, "m-first", 0), "1 … and at the resend door");
}

// ── 2: a let-up resend keeps its spacing ───────────────────────────────────
{
  const k = packetKey(ROOM, "msg", "m-resent");
  markPacketSent(k, 3);
  noteDoorSend("message", ROOM, "m-resent", Date.now(), 3);
  forgetFreshSendsOfClosedLine(ROOM);
  ok(wasRecentlySent(k, 3), "2 a resend after three unacknowledged runs stays held (packet mark)");
  ok(resendNotDue("message", ROOM, "m-resent", 3), "2 … and at the resend door");
}

// ── 3: through the resend door ─────────────────────────────────────────────
{
  let sends = 0;
  const send = async () => { sends++; return true; };
  const req = { kind: "message", roomId: ROOM, receipt: "m-door", unackedBefore: 2, via: "queue" };
  const first = await resendFromQueue(req, send);
  ok(first === true && sends === 1, "3 the queue resend goes out once");
  forgetFreshSendsOfClosedLine(ROOM);
  const second = await resendFromQueue(req, send);
  ok(second === "not-due" && sends === 1, "3 right after the close it is not due — no second send");
  const real = Date.now;
  // 4454d: the spacing is the core's, and the core reads the clock through
  // Date.now — so the stand-in clock may not call into the core itself.
  const spacing = resendSpacingMs(2);
  Date.now = () => real() + spacing;
  try {
    const third = await resendFromQueue(req, send);
    ok(third === true && sends === 2, "3 after its spacing it goes out again");
  } finally { Date.now = real; }
}

// ── 4: a mark set again as a first send is forgotten again ─────────────────
{
  const k = packetKey(ROOM, "msg", "m-again");
  markPacketSent(k, 2);
  markPacketSent(k, 0);
  noteDoorSend("message", ROOM, "m-again", Date.now(), 2);
  noteDoorSend("message", ROOM, "m-again", Date.now(), 0);
  forgetFreshSendsOfClosedLine(ROOM);
  ok(!wasRecentlySent(k, 0) && !resendNotDue("message", ROOM, "m-again", 0),
    "4 the counter back at 0 — the close forgets it again");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nline-flap-resend-letup: all checks passed");
process.exit(0);
