// 3362 — the start-time replan writes ONE diagnostic line, not one per item.
//
// THE FINDING (support #17, 17.10.): every start logged 38 „reminder
// scheduled" lines — `rescheduleAllReminders` (reminder-replan.ts) plans
// every event and time block, and each schedule call wrote its own line.
// Card 5.7 needs the full replan at every start (horizons roll with the day,
// a new zone moves the wall-clock times), so the replan stays whole; only its
// log is one line now.
//
// WHAT THIS RUN ASSERTS:
//   1  a replan over three events and two time blocks writes no
//      „reminder scheduled" line and exactly one „reminder plan replanned",
//      counting event=3/… and block=2/… .
//   2  a single save outside the replan still writes its own
//      „reminder scheduled kind=event" line.
//   3  no caller hands `scheduleReminder` straight to `forEach` — the array
//      index would land in the new tally parameter (CalendarScreen wraps it).
//
// Runs as:  npx tsx tests/reminder-replan-one-line.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// 3897a: card 5's event store and day frame run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { setProbeEnabled, clearProbe, getProbeText } = await import("../src/app/lib/diagnostics.ts");
const { saveCalendarEvents } = await import("../src/app/lib/calendar-events-store.ts");
const { rescheduleAllReminders } = await import("../src/app/lib/reminder-replan.ts");
const { scheduleReminder } = await import("../src/app/lib/reminder-scheduler.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`ok: ${msg}`); else { failed++; console.error(`FAIL: ${msg}`); } };

const dayLines = () => getProbeText("day", "Tag").split("\n");
const count = (needle) => dayLines().filter((l) => l.includes(needle)).length;

const inDays = (n) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ev = (id, n) => ({ id, title: `T${id}`, date: inDays(n), startTime: "10:00", endTime: "11:00", reminder: "30min", reminders: [{ preset: "30min" }] });
saveCalendarEvents([ev("e1", 2), ev("e2", 3), ev("e3", 4)]);
store.set("aregoland_calendar_time_blocks", JSON.stringify([
  { id: "b1", title: "B1", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: "08:00", endTime: "09:00", reminders: [{ preset: "10min" }] },
  { id: "b2", title: "B2", daysOfWeek: [2], startTime: "14:00", endTime: "15:00", reminders: [{ preset: "10min" }] },
]));

setProbeEnabled("day", true);
clearProbe("day");

// ── 1 ──
await rescheduleAllReminders();
ok(count("reminder scheduled") === 0, "1 the replan writes no line per item");
const summary = dayLines().filter((l) => l.includes("reminder plan replanned"));
ok(summary.length === 1, "1 … and exactly one summary line");
ok(/event=3\/\d+/.test(summary[0] ?? "") && /block=2\/\d+/.test(summary[0] ?? ""),
  `1 the summary counts three events and two blocks (${summary[0]?.trim()})`);

// ── 2 ──
clearProbe("day");
await scheduleReminder(ev("e4", 5)).catch(() => {});
ok(count("reminder scheduled") === 1 && count("kind=event") === 1, "2 a single save still writes its own line");

// ── 3 ──
const cal = readFileSync(new URL("../src/app/components/CalendarScreen.tsx", import.meta.url), "utf8");
ok(!/\.forEach\(scheduleSWReminder\)/.test(cal), "3 no caller hands its forEach index to scheduleReminder");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nreminder-replan-one-line: all checks passed");
process.exit(0);
