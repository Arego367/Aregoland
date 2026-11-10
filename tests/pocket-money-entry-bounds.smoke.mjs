// 2950ae (2950c + 2950f) / 3006a — the pocket money bounds at the receive
// door and on this device (src/app/lib/pocket-money.ts, `isCalendarDate` /
// `isBoundedEntry` ~:1019 and their callers). tests/pocket-money.smoke.mjs
// covers the credit schedule, corrections, the history floor (1930) and the
// far-future config stamp; it does NOT cover what this file guards:
//   1) a received booking above MAX_ENTRY_CENTS (1000 €) is refused — before
//      2950 a packet with 10^15 cents stood in the book — and exactly 1000 € is
//      still taken (inclusive bound); this holds for expense, payout and
//      correction alike
//   2) a received booking with an impossible date (2026-02-31) or free text as
//      date is refused
//   3) own expense and own cash request above 1000 € → null; a received cash
//      request above 1000 € is refused
//   4) a received request update with a far-future stamp is refused (2950c) —
//      it would otherwise win every later update
//   5) the child only CONFIRMS a payout: a `confirmed` payout from the child
//      for which no payout lies here is refused; with the guardian's open
//      payout present it is taken
//   6) „paid" again after the payout was filed but the request stayed open
//      (2912x: the resolve failed) — the second tap closes the request and
//      returns the earlier payout instead of null
//   7) send queue: at the cap of 500 the NEW packet is refused, nothing
//      waiting is dropped (the old cap of 30 cut the oldest off silently)
//
// Run:  npx tsx tests/pocket-money-entry-bounds.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const pm = await import("../src/app/lib/pocket-money.ts");
// 4456h: the credit rules are card 11's in the core's cards module — loaded at start in the app.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  applyIncomingPocketMoneyEntry, applyPocketMoneyEntryFromPeer, applyIncomingPocketMoneyRequest,
  addPocketMoneyExpense, addPocketMoneyRequest, markPocketMoneyPaid, loadPocketMoneyRequests,
  loadPocketMoneyLedger, addPocketMoneyPending, loadPocketMoneyPending,
} = pm;

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

const CHILD = "AC-KIND-B";
const GUARDIAN = "AC-V";
// 4350d: the queue per line lies in the travelling pot, addressed by the target
// device — its lines are pair rooms of THIS device ("ME:<peer>").
const ME_DEVICE = "ME";
globalThis.localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME_DEVICE, displayName: "Ich" }));
let seq = 0;
const nextId = (p) => `${p}-${(++seq).toString(16).padStart(16, "0")}`;
const booking = (over = {}) => ({
  id: nextId("pme"), childId: CHILD, kind: "expense", amountCents: 500, date: "2026-10-01",
  createdBy: GUARDIAN, createdAt: "2026-10-01T10:00:00.000Z", ...over,
});
const inBook = (id) => loadPocketMoneyLedger(CHILD, "2026-10-07").some((e) => e.id === id);

console.log("── 1) upper bound on received bookings ──");
const fine = booking();
ok("counter-check: 5 € expense is taken", applyIncomingPocketMoneyEntry(fine) === true && inBook(fine.id));
const atMax = booking({ amountCents: 1_000_00 });
ok("exactly 1000 € is taken (inclusive)", applyIncomingPocketMoneyEntry(atMax) === true);
for (const [kind, over] of [
  ["expense", {}],
  ["payout", { id: nextId("pmp"), kind: "payout", payoutStatus: "pending_child", updatedAt: "2026-10-01T10:00:00.000Z" }],
  ["correction", { id: nextId("pmc"), kind: "correction", refId: fine.id }],
]) {
  const big = booking({ amountCents: 1_000_01, ...over });
  ok(`${kind} of 1000,01 € is refused`, applyIncomingPocketMoneyEntry(big) === false && !inBook(big.id));
}
const huge = booking({ amountCents: 10 ** 15 });
ok("10^15 cents is refused", applyIncomingPocketMoneyEntry(huge) === false);

console.log("── 2) calendar dates ──");
const feb31 = booking({ date: "2026-02-31" });
ok("2026-02-31 is refused", applyIncomingPocketMoneyEntry(feb31) === false && !inBook(feb31.id));
const textDate = booking({ date: "gestern" });
ok("free text as date is refused", applyIncomingPocketMoneyEntry(textDate) === false);
const leap = booking({ date: "2028-02-29" });
ok("a real leap day is taken", applyIncomingPocketMoneyEntry(leap) === true);

console.log("── 3) own bookings and cash requests ──");
ok("own expense of 1000,01 € → null",
  addPocketMoneyExpense({ childId: CHILD, amountCents: 1_000_01, note: "", createdBy: GUARDIAN }) === null);
ok("own expense of 1000 € → kept",
  addPocketMoneyExpense({ childId: CHILD, amountCents: 1_000_00, note: "Rad", createdBy: GUARDIAN }) !== null);
ok("own cash request of 1000,01 € → null",
  addPocketMoneyRequest({ childId: CHILD, kind: "cash", amountCents: 1_000_01, createdBy: CHILD }) === null);
const now = new Date().toISOString();
const bigReq = { id: nextId("pmr"), childId: CHILD, kind: "cash", amountCents: 1_000_01, status: "open", createdBy: CHILD, createdAt: now, updatedAt: now };
ok("received cash request of 1000,01 € is refused", applyIncomingPocketMoneyRequest(bigReq) === false);

console.log("── 4) far-future request stamp ──");
const req = addPocketMoneyRequest({ childId: CHILD, kind: "cash", amountCents: 300, createdBy: CHILD });
ok("request opened", !!req && req.status === "open");
const future = { ...req, status: "declined", resolvedBy: GUARDIAN, updatedAt: "9999-01-01T00:00:00.000Z" };
ok("update with a 9999 stamp is refused", applyIncomingPocketMoneyRequest(future) === false);
ok("…the request is still open", loadPocketMoneyRequests(CHILD).find((r) => r.id === req.id)?.status === "open");

console.log("── 5) the child only confirms ──");
const ghost = booking({ id: nextId("pmp"), kind: "payout", amountCents: 200, createdBy: CHILD, payoutStatus: "confirmed", updatedAt: new Date().toISOString() });
ok("confirmed payout from the child without a payout here → refused", applyPocketMoneyEntryFromPeer(ghost, true) === false && !inBook(ghost.id));
const payout = markPocketMoneyPaid(req, GUARDIAN);
ok("guardian marks the request paid → pending payout", !!payout && payout.payoutStatus === "pending_child");
const childConfirm = { ...payout, payoutStatus: "confirmed", updatedAt: new Date(Date.now() + 1000).toISOString() };
ok("confirmed payout for the open one → taken",
  applyPocketMoneyEntryFromPeer(childConfirm, true) === true
    && loadPocketMoneyLedger(CHILD, "2026-12-31").find((e) => e.id === payout.id)?.payoutStatus === "confirmed");

console.log("── 6) second „paid\" tap after a failed resolve ──");
const req2 = addPocketMoneyRequest({ childId: CHILD, kind: "cash", amountCents: 400, createdBy: CHILD });
// The state a first tap left behind when the resolve failed: payout filed, request open.
const filed = { id: `pmp-${req2.id}`, childId: CHILD, kind: "payout", amountCents: 400, date: "2026-10-01",
  createdBy: GUARDIAN, createdAt: new Date().toISOString(), payoutStatus: "pending_child", updatedAt: new Date().toISOString() };
ok("stage: payout filed, request still open",
  applyIncomingPocketMoneyEntry(filed) === true && loadPocketMoneyRequests(CHILD).find((r) => r.id === req2.id)?.status === "open");
const again = markPocketMoneyPaid(req2, GUARDIAN);
ok("second tap returns the earlier payout", again?.id === filed.id);
ok("…and closes the request", loadPocketMoneyRequests(CHILD).find((r) => r.id === req2.id)?.status === "done");
ok("…and books no second payout",
  loadPocketMoneyLedger(CHILD, "2026-12-31").filter((e) => e.id === filed.id).length === 1);

console.log("── 7) send queue cap ──");
const ROOM = "ME:pm-room-cap";
let allIn = true;
const firstPkt = booking();
allIn = addPocketMoneyPending(ROOM, { kind: "entry", entry: firstPkt }) && allIn;
for (let i = 1; i < 500; i++) allIn = addPocketMoneyPending(ROOM, { kind: "entry", entry: booking() }) && allIn;
ok("500 packets queued", allIn && loadPocketMoneyPending(ROOM).length === 500);
const overflow = booking();
ok("packet 501 is refused (false)", addPocketMoneyPending(ROOM, { kind: "entry", entry: overflow }) === false);
const q = loadPocketMoneyPending(ROOM);
ok("the oldest packet still waits, the refused one is absent",
  q.length === 500 && q.some((p) => p.entry?.id === firstPkt.id) && !q.some((p) => p.entry?.id === overflow.id));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
