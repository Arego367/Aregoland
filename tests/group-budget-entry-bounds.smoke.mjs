// 2950ae (2950c + 2950f) / 3006a — the group budget's received expense rows
// and its send queue (src/app/lib/group-budget.ts, `isBudgetEntryMalformed`
// ~:462, `applyIncomingBudgetEntry`, `addBudgetExpense`, `addBudgetPending`).
//
// Until 2950 fractions were rounded, amounts capped silently, 0 accepted, any
// string stored as a date, a far-future stamp froze the row, and a full send
// queue silently dropped its OLDEST packets. What each check guards:
//   1) a well-formed foreign expense is taken (counter-check)
//   2) refused as malformed: fraction, 0, negative, above MAX_EXPENSE_CENTS
//      (10 000 €), unsafe integer, impossible date (2026-02-31), free text as
//      date, unparsable updatedAt, wrong id band, credit kind
//   3) exactly MAX_EXPENSE_CENTS is still accepted (bound is inclusive)
//   4) a stamp far in the future is refused (2950c) — a stamp from the near
//      future (within tolerance) is not
//   5) own entry: the same upper bound (no row here that nobody else takes)
//   6) send queue: at the cap the NEW packet is refused (`false`), the oldest
//      waiting packet is still there
//
// Run:  npx tsx tests/group-budget-entry-bounds.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const budget = await import("../src/app/lib/group-budget.ts");
// Card 11: the budget runs in the core's cards module (4004a) — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { isBudgetEntryMalformed, applyIncomingBudgetEntry, addBudgetExpense, addBudgetPending, loadBudgetPending, loadBudgetLedger } = budget;

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

const G = "grp-test-1";
const MEMBER = "aabbccddeeff";
const ME = "112233445566";
let seq = 0;
const row = (over = {}) => ({
  id: `gbe-${(++seq).toString(16).padStart(16, "0")}`,
  groupId: G, memberDeviceId: MEMBER, kind: "expense",
  amountCents: 250, date: "2026-10-01",
  createdAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z",
  ...over,
});
const inLedger = (id) => loadBudgetLedger(G, MEMBER, "2026-10-07").some((e) => e.id === id);

console.log("── 1) counter-check ──");
const good = row();
ok("well-formed row is not malformed", isBudgetEntryMalformed(good) === false);
ok("well-formed row is taken into the ledger", applyIncomingBudgetEntry(good) === true && inLedger(good.id));

console.log("── 2) malformed rows ──");
const bad = [
  ["fractional cents", { amountCents: 12.5 }],
  ["zero", { amountCents: 0 }],
  ["negative", { amountCents: -100 }],
  ["above 10 000 €", { amountCents: 10_000_01 }],
  ["unsafe integer", { amountCents: 2 ** 60 }],
  ["amount as string", { amountCents: "250" }],
  ["impossible date 2026-02-31", { date: "2026-02-31" }],
  ["free text as date", { date: "yesterday" }],
  ["unparsable updatedAt", { updatedAt: "not-a-time" }],
  ["credit id band", { id: `gb-${G}-${MEMBER}-2026-10-01` }],
  ["credit kind", { kind: "credit" }],
];
for (const [label, over] of bad) {
  const r = row(over);
  ok(`${label} → malformed and not taken`, isBudgetEntryMalformed(r) === true && applyIncomingBudgetEntry(r) === false && !inLedger(r.id));
}

console.log("── 3) inclusive upper bound ──");
const max = row({ amountCents: 10_000_00 });
ok("exactly 10 000 € is taken", isBudgetEntryMalformed(max) === false && applyIncomingBudgetEntry(max) === true);
const leap = row({ date: "2028-02-29" });
ok("a real leap day is a calendar date", isBudgetEntryMalformed(leap) === false);

console.log("── 4) future stamps ──");
const far = row({ updatedAt: "9999-01-01T00:00:00.000Z" });
ok("far-future stamp: not malformed, but not taken (later)", isBudgetEntryMalformed(far) === false && applyIncomingBudgetEntry(far) === false && !inLedger(far.id));
const near = row({ updatedAt: new Date(Date.now() + 5_000).toISOString() });
ok("stamp 5 s ahead is taken", applyIncomingBudgetEntry(near) === true);

console.log("── 5) own entry ──");
ok("own expense above 10 000 € → null", addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 10_000_01 }) === null);
ok("own expense of 0 → null", addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 0 }) === null);
const own = addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 10_000_00, note: "Bike" });
ok("own expense of exactly 10 000 € → kept, and it passes the receive check", !!own && isBudgetEntryMalformed(own) === false);

console.log("── 6) send queue cap ──");
// 4348: the queue lies in the travelling pot, addressed by the TARGET device — a
// room is a pair room of THIS device (`targetOfRoom`), so the world has one.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me", keyType: "jwk" }));
const ROOM = "me:peer-cap";
let allIn = true;
const first = row();
allIn = addBudgetPending(ROOM, { kind: "entry", item: first }) && allIn;
for (let i = 1; i < 500; i++) allIn = addBudgetPending(ROOM, { kind: "entry", item: row() }) && allIn;
ok("500 packets queued", allIn && loadBudgetPending(ROOM).length === 500);
const overflow = row();
ok("packet 501 is refused (false)", addBudgetPending(ROOM, { kind: "entry", item: overflow }) === false);
const q = loadBudgetPending(ROOM);
ok("queue still 500, oldest packet still waiting, the refused one absent",
  q.length === 500 && q.some((p) => p.item.id === first.id) && !q.some((p) => p.item.id === overflow.id));
ok("a newer state of a WAITING slot still replaces it at the cap",
  addBudgetPending(ROOM, { kind: "entry", item: { ...first, amountCents: 300 } }) === true
    && loadBudgetPending(ROOM).find((p) => p.item.id === first.id)?.item.amountCents === 300);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
