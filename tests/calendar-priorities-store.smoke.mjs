// 3372g — the calendar priorities store (calendar-priorities.ts, split out of
// slot-requests.ts at 3300g). Load keeps only strings and survives junk, save
// announces the change, and the one-time cleanup removes both stores of the
// former appointment requests (R6) and nothing else.
//
// Runs as:  npx tsx tests/calendar-priorities-store.smoke.mjs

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
const events = [];
globalThis.window = { dispatchEvent: (e) => { events.push(e.type); return true; }, addEventListener() {}, removeEventListener() {} };

const { loadCalendarPriorities, saveCalendarPriorities, dropFormerSlotRequestStores } =
  await import("../src/app/lib/calendar-priorities.ts");

ok(JSON.stringify(loadCalendarPriorities()) === "[]", "nothing stored → empty order");

saveCalendarPriorities(["sub:B", "personal"]);
ok(JSON.stringify(loadCalendarPriorities()) === '["sub:B","personal"]', "save → load returns the order");
ok(events.includes("aregoland-calendar-priorities-changed"), "save announces aregoland-calendar-priorities-changed");

const key = [...store.keys()].find((k) => store.get(k) === '["sub:B","personal"]');
store.set(key, JSON.stringify(["personal", 7, null, "sub:A"]));
ok(JSON.stringify(loadCalendarPriorities()) === '["personal","sub:A"]', "non-string entries are dropped");
store.set(key, "{not json");
ok(JSON.stringify(loadCalendarPriorities()) === "[]", "unreadable store → empty order, no throw");
store.set(key, '{"a":1}');
ok(JSON.stringify(loadCalendarPriorities()) === "[]", "a non-array → empty order");

store.set("aregoland_calendar_slot_requests", "[1]");
store.set("aregoland_calendar_slot_outbox", "[2]");
store.set("aregoland_unrelated", "x");
dropFormerSlotRequestStores();
ok(!store.has("aregoland_calendar_slot_requests"), "former inbox store is gone");
ok(!store.has("aregoland_calendar_slot_outbox"), "former outbox store is gone");
ok(store.get("aregoland_unrelated") === "x" && store.has(key), "other stores, the priorities included, stay");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncalendar-priorities-store: all checks green");
