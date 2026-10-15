// 3197 (audit P7-3) — an „Eigene" reminder without a number fires at the
// number the form showed, not at the start.
//
// The forms now store 15 (event, block) / 60 (birthday) the moment a row is
// switched to „Eigene"; rows saved before that carry `preset: 'custom'` with no
// `customMinutes`. The scheduler reads such a row as the shown default:
//   E1  event row `custom` without minutes → 15 min before the start
//   E2  event row `custom` with 40        → 40 min before (anchor)
//   B1  block row `custom` without minutes → 15 min before the block
//   G1  birthday: since 3300f no own rows any more — the rules of Settings →
//       Alltag → Geburtstage hold for every birthday; „1 Tag vorher" fires
//       the day before at 09:00
//
// Runs as:  TZ=Europe/Berlin npx tsx tests/reminder-custom-default.smoke.mjs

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
globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;

const { scheduleReminder, scheduleBlockReminder, scheduleBirthdayReminder } = await import("../src/app/lib/reminder-scheduler.ts");
const { readAllReminders } = await import("../src/app/lib/reminder-store.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};
const MIN = 60_000;
const pad = (n) => String(n).padStart(2, "0");
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fireOf = async (id) => (await readAllReminders()).find((r) => r.eventId === id)?.fireAt;

// Ten days ahead, 10:00 local — far enough that every offset lies in the future.
const day = new Date();
day.setDate(day.getDate() + 10);
day.setHours(10, 0, 0, 0);
const ds = dateStr(day);

await scheduleReminder({ id: "e1", title: "E1", date: ds, startTime: "10:00", duration: "1h", color: "blue", reminders: [{ preset: "custom" }] });
ok((await fireOf("e1")) === day.getTime() - 15 * MIN, "E1 event custom without number fires 15 min before");

await scheduleReminder({ id: "e2", title: "E2", date: ds, startTime: "10:00", duration: "1h", color: "blue", reminders: [{ preset: "custom", customMinutes: 40 }] });
ok((await fireOf("e2")) === day.getTime() - 40 * MIN, "E2 event custom 40 fires 40 min before");

const dow = (day.getDay() + 6) % 7; // 0 = Monday
const block = { id: "b1", name: "B1", daysOfWeek: [dow], startTime: "10:00", endTime: "11:00", color: "blue", reminders: [{ preset: "custom" }] };
await scheduleBlockReminder(block, [block]);
const blockFires = (await readAllReminders()).filter((r) => r.eventId.startsWith("block:b1:")).map((r) => r.fireAt);
ok(blockFires.length === 1 && new Date(blockFires[0] + 15 * MIN).getHours() === 10 && new Date(blockFires[0] + 15 * MIN).getMinutes() === 0,
  "B1 block custom without number fires 15 min before");

await scheduleBirthdayReminder({ id: "g1", name: "G1", date: `${pad(day.getMonth() + 1)}-${pad(day.getDate())}`, reminders: [] }, [{ count: 1, unit: "days" }]);
const g = (await readAllReminders()).find((r) => r.eventId.startsWith("birthday:g1:"));
const at9 = new Date(day); at9.setHours(9, 0, 0, 0); at9.setDate(at9.getDate() - 1);
ok(g?.fireAt === at9.getTime(), "G1 birthday rule „1 Tag vorher\" fires the day before at 09:00");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
