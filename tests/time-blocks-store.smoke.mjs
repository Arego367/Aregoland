// 3372f — the time blocks store (time-blocks-store.ts, moved out of
// CalendarScreen at 3300e so Settings → Alltag → Wochenansicht and the Alltag
// screen store through ONE path).
//
//   T1 load migrates the old format (one weekday + type → days, name,
//      interruptible) and merges the old DND lists into allowedContacts
//   T2 load sorts by priority and gives duplicate zeros their place
//   T3 persist (the real module): priorities re-indexed in list order, the
//      change announced, the list stored
//   T4 persist (driven, sync and reminders recorded): only blocks that really
//      changed are stamped and sent — a reorder IS a change (2944b #15) —,
//      a new one goes as „add“, a removed one is sent as removed and its
//      reminders cancelled, and every kept block's reminders are planned anew
//
// Runs as:  npx tsx tests/time-blocks-store.smoke.mjs

import { cut, drive, settle } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };
const J = JSON.stringify;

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
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

const KEY = "aregoland_calendar_time_blocks";
// 4460e: the stored list's rules are card 5's part `blocks`, in the cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const tb = await import("../src/app/lib/time-blocks-store.ts");
const dayCore = await import("../src/app/lib/day-core.ts");

// T1
store.set(KEY, J([
  { id: "old", dayOfWeek: 2, type: "interruptible", startTime: "08:00", endTime: "12:00" },
  { id: "dnd", name: "Fokus", daysOfWeek: [1], startTime: "13:00", endTime: "15:00", priority: 1, isInterruptible: false,
    doNotDisturb: { enabled: true, allowedMessagers: ["a", "b"], allowedCallers: ["b", "c"], notificationMode: "silent" } },
]));
const [m, d] = tb.loadTimeBlocks();
ok(J(m.daysOfWeek) === "[2]" && m.name === "Unterbrechbar" && m.isInterruptible === true && m.priority === 0, "T1 one weekday + type → days, name, interruptible");
ok(J(d.doNotDisturb) === J({ enabled: true, allowedContacts: ["a", "b", "c"], notificationMode: "silent" }), "T1 old DND lists merge into allowedContacts");

// T2
store.set(KEY, J([
  { id: "x", name: "X", daysOfWeek: [0], startTime: "08:00", endTime: "09:00", priority: 0, isInterruptible: false },
  { id: "y", name: "Y", daysOfWeek: [1], startTime: "08:00", endTime: "09:00", priority: 0, isInterruptible: false },
  { id: "z", name: "Z", daysOfWeek: [2], startTime: "08:00", endTime: "09:00", priority: 1, isInterruptible: false },
]));
const sorted = tb.loadTimeBlocks();
ok(J(sorted.map((b) => [b.id, b.priority])) === '[["x",0],["y",1],["z",1]]', "T2 a later zero takes its index, then all sort by priority");

// T3 — the real module end to end
const blocks = [
  { id: "a", name: "Arbeit", daysOfWeek: [0, 1, 2, 3, 4], startTime: "09:00", endTime: "17:00", priority: 7, isInterruptible: false },
  { id: "b", name: "Sport", daysOfWeek: [5], startTime: "10:00", endTime: "11:00", priority: 3, isInterruptible: true },
];
store.delete(KEY);
events.length = 0;
const stored = tb.persistTimeBlockList(blocks);
ok(J(stored.map((b) => [b.id, b.priority])) === '[["a",0],["b",1]]', "T3 priorities follow the list order");
ok(J(JSON.parse(store.get(KEY)).map((b) => b.id)) === '["a","b"]' && events.includes(tb.TIME_BLOCKS_CHANGED_EVENT), "T3 stored and announced");

// T4 — the same function, its sync and reminder calls recorded
const src = cut("src/app/lib/time-blocks-store.ts", "persistTimeBlockList");
const prev = [
  { id: "a", name: "Arbeit", daysOfWeek: [0], startTime: "09:00", endTime: "17:00", priority: 0, isInterruptible: false, updatedAt: "2026-10-01T00:00:00.000Z" },
  { id: "b", name: "Sport", daysOfWeek: [5], startTime: "10:00", endTime: "11:00", priority: 1, isInterruptible: true, updatedAt: "2026-10-01T00:00:00.000Z" },
  { id: "c", name: "Chor", daysOfWeek: [3], startTime: "19:00", endTime: "21:00", priority: 2, isInterruptible: true, updatedAt: "2026-10-01T00:00:00.000Z" },
];
function run(next) {
  const rec = { upsert: [], remove: [], cancel: [], schedule: [], saved: null };
  const scope = {
    loadTimeBlocks: () => prev.map((b) => ({ ...b })),
    stampUpdatedAt: (b) => ({ ...b, updatedAt: "2026-10-17T12:00:00.000Z" }),
    broadcastBlockUpsert: (b, mode) => { rec.upsert.push([b.id, mode]); },
    broadcastBlockRemove: (id) => { rec.remove.push(id); },
    cancelBlockReminder: async (id) => { rec.cancel.push(id); },
    scheduleBlockReminder: async (b) => { rec.schedule.push(b.id); },
    saveTimeBlocks: (list) => { rec.saved = list; },
    // 4460e: the decisions are the core's (part `blocks`), asked for real.
    askDay: dayCore.askDay,
    askNotificationPermissionOnUse: () => {},
  };
  const out = drive(src.text, scope, { strict: true }).value(next);
  return { rec, out };
}

let r = run(prev.map((b) => ({ ...b })));
await settle();
ok(r.rec.upsert.length === 0 && r.rec.remove.length === 0, "T4 nothing changed → nothing sent");
ok(r.out.every((b) => b.updatedAt === "2026-10-01T00:00:00.000Z"), "T4 nothing changed → no new stamps");
ok(J(r.rec.schedule.sort()) === '["a","b","c"]', "T4 every block's reminders are planned anew");

r = run([{ ...prev[0], endTime: "16:00" }, prev[1], prev[2]].map((b) => ({ ...b })));
await settle();
ok(J(r.rec.upsert) === '[["a","update"]]', "T4 one changed block → only it is sent, as an update");
ok(r.out[0].updatedAt === "2026-10-17T12:00:00.000Z" && r.out[1].updatedAt === "2026-10-01T00:00:00.000Z", "T4 only the changed block is stamped");

r = run([prev[1], prev[0], prev[2]].map((b) => ({ ...b })));
await settle();
ok(J(r.rec.upsert.map((u) => u[0]).sort()) === '["a","b"]', "T4 a reorder sends the blocks whose place changed (2944b #15)");
ok(J(r.out.map((b) => [b.id, b.priority])) === '[["b",0],["a",1],["c",2]]', "T4 the new places are the priorities");

r = run([prev[0], prev[1], { id: "d", name: "Neu", daysOfWeek: [6], startTime: "08:00", endTime: "09:00", priority: 9, isInterruptible: false }].map((b) => ({ ...b })));
await settle();
ok(J(r.rec.upsert) === '[["d","add"]]', "T4 a new block goes as „add“");
ok(J(r.rec.remove) === '["c"]' && r.rec.cancel.includes("c") && !r.rec.schedule.includes("c"), "T4 a removed block is sent as removed and its reminders cancelled, not re-planned");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ntime-blocks-store: all checks green");
process.exit(0);
