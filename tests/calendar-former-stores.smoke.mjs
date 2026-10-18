// 3382cg — the one-time cleanup of removed calendar features
// (calendar-former-stores.ts; until 3382cg the cleanup half of the former
// calendar-priorities.ts, 3372g). It removes both stores of the former
// appointment requests and the order of the former „Kalender-Prioritäten"
// setting (R6), and nothing else.
//
// Runs as:  npx tsx tests/calendar-former-stores.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = { dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} };

const { dropFormerCalendarStores } = await import("../src/app/lib/calendar-former-stores.ts");

store.set("aregoland_calendar_slot_requests", "[1]");
store.set("aregoland_calendar_slot_outbox", "[2]");
store.set("aregoland_calendar_priorities", '["personal","sub:A"]');
store.set("aregoland_calendar_events", "[]");
store.set("aregoland_unrelated", "x");
dropFormerCalendarStores();
ok(!store.has("aregoland_calendar_slot_requests"), "former inbox store is gone");
ok(!store.has("aregoland_calendar_slot_outbox"), "former outbox store is gone");
ok(!store.has("aregoland_calendar_priorities"), "former calendar priorities order is gone");
ok(store.get("aregoland_calendar_events") === "[]" && store.get("aregoland_unrelated") === "x", "other stores stay");

dropFormerCalendarStores();
ok(store.size === 2, "a second run on a clean device changes nothing");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncalendar-former-stores: all checks green");
