// Reminders in quiet hours + the server sync stamp (2944d #8/#10/#21).
//
//   • quietEndAt: end of a running quiet window, chained windows, over midnight
//   • selectQuietDeferrals: due entries inside a still-running quiet period get
//     the end as new time; too old ones and ones outside quiet stay untouched
//   • nextReminderStamp: strictly increasing per device, also within one ms
//     and with the clock set back
//
// Runs as:  TZ=Europe/Berlin npx tsx tests/reminder-quiet-sync.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// 4021: the stamp rule runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const quietMod = await import("../src/app/lib/reminder-quiet.ts");
const { quietEndAt } = quietMod;
const { selectQuietDeferrals, nextReminderStamp } = await import("../src/app/lib/reminder-sync.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const ALL = [0, 1, 2, 3, 4, 5, 6];
// Monday 2026-10-05 in local time.
const at = (d, h, m = 0) => new Date(2026, 9, d, h, m, 0, 0).getTime();

// ── quietEndAt ──
const night = [{ start: "22:00", end: "07:00", days: ALL }];
ok(quietEndAt(night, at(5, 23)) === at(6, 7), "23:00 in a 22–07 window → next day 07:00");
ok(quietEndAt(night, at(6, 3)) === at(6, 7), "03:00 (window of the day before) → 07:00 same day");
ok(quietEndAt(night, at(5, 12)) === null, "noon → not quiet");
ok(quietEndAt(night, at(6, 7)) === null, "exactly at the end → not quiet any more");
ok(quietEndAt([{ start: "22:00", end: "07:00", days: [0] }], at(7, 3)) === null, "window only on Monday does not cover Wednesday night");
const chain = [{ start: "08:00", end: "13:00", days: ALL }, { start: "13:00", end: "15:00", days: ALL }];
ok(quietEndAt(chain, at(5, 9)) === at(5, 15), "touching windows count as one chain (09:00 → 15:00)");
ok(quietEndAt([], at(5, 23)) === null, "no windows → never quiet");
ok(quietEndAt([{ start: "00:00", end: "00:00", days: ALL }], at(5, 9)) === null, "empty window (start = end) is ignored");

// ── selectQuietDeferrals ──
const now = at(5, 23, 30);
const plan = [
  { eventId: "a", title: "", body: "", fireAt: at(5, 23) },        // due, in quiet → defer
  { eventId: "b", title: "", body: "", fireAt: at(5, 21) },        // due, before quiet → leave (shown normally)
  { eventId: "c", title: "", body: "", fireAt: at(6, 1) },         // future → leave
  { eventId: "d", title: "", body: "", fireAt: at(3, 23) },        // older than catch-up → leave (pruned elsewhere)
];
const picks = selectQuietDeferrals(plan, night, now);
ok(picks.length === 1 && picks[0].entry.eventId === "a" && picks[0].until === at(6, 7), "only the due entry inside the running quiet period moves, to its end");
ok(selectQuietDeferrals(plan, [], now).length === 0, "no quiet windows → nothing moves");
ok(selectQuietDeferrals(plan, night, at(6, 8)).length === 0, "quiet already over → nothing moves");

// ── service worker: quiet hours with the app closed (6373a02e regression) ──
// Deferring in the worker is only safe when an open app re-syncs the server;
// with no window the server never wakes again and the reminder was lost.
{
  const { quietReminderAction } = quietMod;
  ok(typeof quietReminderAction === "function", "quietReminderAction exists");
  if (typeof quietReminderAction === "function") {
    ok(quietReminderAction(null, false) === "show", "not quiet → shown");
    ok(quietReminderAction(at(6, 7), true) === "defer", "quiet + open app → deferred (the app re-syncs)");
    ok(quietReminderAction(at(6, 7), false) === "show-silent", "quiet + app closed → shown silently, not lost");
  }
  const { readFileSync } = await import("node:fs");
  const sw = readFileSync(new URL("../src/sw.ts", import.meta.url), "utf8");
  const fire = sw.slice(sw.indexOf("async function fireDueReminders("), sw.indexOf("let nextTimer"));
  ok(/quietReminderAction\(quietEnd, /.test(fire), "fireDueReminders decides with quietReminderAction");
  ok(/quietAction === "defer"[\s\S]*saveReminders\(/.test(fire), "only the defer branch moves the plan");
  ok(/quietAction === "show-silent" \? \{ silent: true \}/.test(fire), "the closed-app case shows silently");
}

// ── nextReminderStamp ──
ok(nextReminderStamp(1000, 0) === 1000, "first stamp is the clock");
ok(nextReminderStamp(1000, 1000) === 1001, "same millisecond → +1");
ok(nextReminderStamp(900, 1000) === 1001, "clock set back → still above the last stamp");
ok(nextReminderStamp(2000, 1000) === 2000, "clock ahead of the last stamp → the clock");

console.log(failed === 0 ? "\nAlle Tests grün." : `\n${failed} Test(s) rot.`);
process.exit(failed === 0 ? 0 : 1);
