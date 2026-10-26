// 3300 — the Alltag rebuild: what the new screens rest on.
//
// Sichert ab:
//   L  normalizeDayLayout: a stored or received layout made whole — unknown
//      card keys dropped, missing ones appended, a broken state falls back,
//      reminder rules outside 1..99 or with an unknown unit dropped, at most
//      five; „Zu"/„Offen"/„Aus" per card survive a save.
//   R  birthdayReminderDate: days/weeks/months before, a month back from the
//      31st lands on the last day of the shorter month, the hour stays.
//   A  „Absagen" (cancelTask): a one-off task is out of the day as `done`
//      WITHOUT `completedAt` (no reward point); an occurrence carries its
//      `cancelledAt` and only that day is off; „Wieder öffnen" (reopenTask)
//      brings both back to open; a done one-off reopens as before.
//   M  mergeTaskReplicas keeps an occurrence's „abgesagt" from the older
//      replica when its stamp is newer (per date, like the ticks).
//   S  „Absagen" on a SHARED task (3300n) ends it for everyone: a member's
//      call-off arrives with `cancel: "set"` and sets the task's mark; a
//      stranger's is refused; an older mark changes nothing, a newer lift
//      takes it back; on a series the call-off beats a tick of that day; the
//      own-device merge keeps the later mark and its fields.
//   B  shownBirthdays: a contact's own note gives the date, an old imported
//      copy of that contact stands back, a hand-entered one stays; switched
//      off → none.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/alltag-umbau.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

let failed = 0;
function ok(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
}

const { normalizeDayLayout, loadDayLayout, setDayCardState, moveDayCard, updateDayLayout, DAY_CARD_KEYS } = await import("../src/app/lib/day-layout.ts");
const { birthdayReminderDate } = await import("../src/app/lib/calendar-birthdays.ts");
const { loadTasks, addTask, markTaskDone, cancelTask, reopenTask, expandTaskOccurrences } = await import("../src/app/lib/tasks.ts");
const { mergeTaskReplicas } = await import("../src/app/lib/tasks-sync.ts");
const { rewardActivityByDay } = await import("../src/app/lib/task-rewards.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

// ── L ──
console.log("── Layout ──");
const l1 = normalizeDayLayout({ order: ["lists", "bogus", "events", "lists"], cards: { events: "off", meals: "weird" }, birthdays: { reminders: [{ count: 0, unit: "days" }, { count: 3, unit: "weeks" }, { count: 2, unit: "years" }] } });
ok(l1.order[0] === "lists" && l1.order[1] === "events", "L order keeps the known keys in their order, once");
ok(l1.order.length === DAY_CARD_KEYS.length && !l1.order.includes("bogus"), "L unknown key dropped, missing ones appended");
ok(l1.cards.events === "off" && l1.cards.meals === "open" && l1.cards.lists === "closed", "L states: kept, broken → default, lists default closed");
ok(l1.birthdays.reminders.length === 1 && l1.birthdays.reminders[0].count === 3 && l1.birthdays.reminders[0].unit === "weeks", "L reminder rules outside 1..99 or with unknown unit dropped");
ok(normalizeDayLayout({ birthdays: { reminders: Array.from({ length: 9 }, () => ({ count: 1, unit: "days" })) } }).birthdays.reminders.length === 5, "L at most five reminder rules");
ok(normalizeDayLayout(null).weekPlan === true && normalizeDayLayout(null).birthdays.show === true, "L nothing stored → week plan and birthdays on");
setDayCardState("tasks", "closed");
moveDayCard(loadDayLayout().order.indexOf("tasks"), 0);
ok(loadDayLayout().cards.tasks === "closed" && loadDayLayout().order[0] === "tasks", "L state and order survive a save");
updateDayLayout((l) => ({ ...l, weekPlan: false }));
ok(loadDayLayout().weekPlan === false, "L week plan off is kept");

// ── R ──
console.log("── Reminder dates ──");
const bd = new Date(2027, 2, 31, 9, 0);
const r1 = birthdayReminderDate(bd, { count: 1, unit: "months" });
ok(r1.getMonth() === 1 && r1.getDate() === 28 && r1.getHours() === 9, "R 31 March − 1 month = 28 February, 09:00");
const r2 = birthdayReminderDate(bd, { count: 2, unit: "weeks" });
ok(r2.getMonth() === 2 && r2.getDate() === 17, "R 2 weeks before 31 March = 17 March");
const r3 = birthdayReminderDate(new Date(2027, 0, 2, 9, 0), { count: 3, unit: "days" });
ok(r3.getFullYear() === 2026 && r3.getMonth() === 11 && r3.getDate() === 30, "R 3 days before 2 January crosses the year");

// ── A ──
console.log("── Absagen ──");
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const one = addTask({ title: "Fenster putzen" });
cancelTask(one.id);
let t1 = loadTasks().find((t) => t.id === one.id);
ok(t1.status === "done" && !!t1.cancelledAt && !t1.completedAt, "A one-off called off: done, cancelledAt, no completedAt");
ok(!Object.values(rewardActivityByDay(loadTasks(), "me")).some((n) => n > 0), "A …and earns no reward point");
reopenTask(one.id);
t1 = loadTasks().find((t) => t.id === one.id);
ok(t1.status === "open" && !t1.cancelledAt, "A reopened: open, cancelledAt gone");
markTaskDone(one.id);
ok(!!loadTasks().find((t) => t.id === one.id).completedAt, "A done after all: completedAt set");
reopenTask(one.id);
ok(loadTasks().find((t) => t.id === one.id).status === "open", "A a done one-off reopens too");

const series = addTask({ title: "Müll rausbringen", dueDate: today, recurrence: "FREQ=DAILY;INTERVAL=1" });
const occId = `${series.id}@${today}`;
cancelTask(occId);
let occ = expandTaskOccurrences(loadTasks(), today, today).find((t) => t.id === occId);
ok(occ.status === "done" && !!occ.cancelledAt, "A occurrence called off: done for today, with cancelledAt");
ok(!(loadTasks().find((t) => t.id === series.id).completedDates?.[today]), "A …no completion counted");
const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
ok(expandTaskOccurrences(loadTasks(), tomorrow, tomorrow)[0]?.status === "open", "A …tomorrow stays open");
reopenTask(occId);
occ = expandTaskOccurrences(loadTasks(), today, today).find((t) => t.id === occId);
ok(occ.status === "open" && !occ.cancelledAt, "A occurrence reopened");
cancelTask(occId);
markTaskDone(occId);
ok(!loadTasks().find((t) => t.id === series.id).cancelledDates?.[today], "A done replaces called off");

// ── M ──
console.log("── Merge ──");
const base = { id: "m1", title: "M", status: "open", createdAt: "2026-01-01T00:00:00.000Z", recurrence: "FREQ=DAILY", dueDate: "2026-10-01" };
const older = { ...base, updatedAt: "2026-10-10T10:00:00.000Z", cancelledDates: { "2026-10-12": "2026-10-12T08:00:00.000Z" }, occStamps: { "2026-10-12": "2026-10-12T08:00:00.000Z" } };
const newer = { ...base, updatedAt: "2026-10-11T10:00:00.000Z", completedDates: { "2026-10-11": 1 }, occStamps: { "2026-10-11": "2026-10-11T10:00:00.000Z" } };
const merged = mergeTaskReplicas(newer, older);
ok(merged.cancelledDates?.["2026-10-12"] && merged.completedDates?.["2026-10-11"] === 1, "M a call-off from the older replica on another day survives");
const newer2 = { ...base, updatedAt: "2026-10-13T10:00:00.000Z", completedDates: { "2026-10-12": 1 }, occStamps: { "2026-10-12": "2026-10-12T09:00:00.000Z" } };
const merged2 = mergeTaskReplicas(newer2, older);
ok(!merged2.cancelledDates?.["2026-10-12"] && merged2.completedDates?.["2026-10-12"] === 1, "M same day: the newer stamp (done) wins over the call-off");

// ── S ──
console.log("── Geteilt absagen ──");
{
  const { applyTaskCancelMark, saveTasks } = await import("../src/app/lib/tasks.ts");
  const { handleTaskStatusUpdate } = await import("../src/app/lib/task-invitations.ts");
  const shared = { id: "sh1", title: "Rasen mähen", status: "open", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z",
    invitedBy: "dev-me", invitedMembers: [
      { deviceId: "dev-me", name: "Ich", status: "open", updatedAt: "2026-10-01T00:00:00.000Z" },
      { deviceId: "dev-karin", name: "Karin", status: "open", updatedAt: "2026-10-01T00:00:00.000Z" },
    ] };
  const series = { ...shared, id: "sh2", recurrence: "FREQ=DAILY", dueDate: "2026-10-01", completedDates: { "2026-10-12": 1 } };
  saveTasks([...loadTasks().filter((t) => t.id !== "sh1" && t.id !== "sh2"), shared, series]);
  const msg = (over) => ({ _t: "task_status_update", taskId: "sh1", deviceId: "dev-karin", name: "Karin", status: "open", updatedAt: "2026-10-01T00:00:00.000Z", cancel: "set", cancelAt: "2026-10-12T09:00:00.000Z", ...over });
  ok(handleTaskStatusUpdate(msg({}), "dev-karin") === true, "S a member's call-off is taken");
  let t = loadTasks().find((x) => x.id === "sh1");
  ok(t.cancelledAt === "2026-10-12T09:00:00.000Z" && t.cancelMarks["*"].by === "dev-karin" && t.cancelMarks["*"].name === "Karin", "S …the task is called off for me too, with who did it");
  ok(t.invitedMembers.find((m) => m.deviceId === "dev-karin").status === "open", "S …and Karin's own status is not touched");
  ok(handleTaskStatusUpdate(msg({ deviceId: "dev-mallory", name: "M", cancel: "lift", cancelAt: "2026-10-12T10:00:00.000Z" }), "dev-mallory") === false, "S a stranger's lift is refused");
  ok(!!loadTasks().find((x) => x.id === "sh1").cancelledAt, "S …the call-off stays");
  applyTaskCancelMark("sh1", "*", { by: "dev-me", name: "Ich", at: "2026-10-12T08:00:00.000Z", lifted: true });
  ok(!!loadTasks().find((x) => x.id === "sh1").cancelledAt, "S an OLDER lift changes nothing");
  handleTaskStatusUpdate(msg({ cancel: "lift", cancelAt: "2026-10-12T11:00:00.000Z" }), "dev-karin");
  t = loadTasks().find((x) => x.id === "sh1");
  ok(!t.cancelledAt && t.cancelMarks["*"].lifted === true, "S a newer lift takes it back for everyone");
  handleTaskStatusUpdate(msg({ taskId: "sh2", date: "2026-10-12", cancelAt: "2026-10-12T12:00:00.000Z" }), "dev-karin");
  const occ = expandTaskOccurrences(loadTasks(), "2026-10-12", "2026-10-12").find((x) => x.id === "sh2@2026-10-12");
  ok(occ.status === "done" && !!occ.cancelledAt, "S on a series the call-off of a day beats its tick");
  ok(expandTaskOccurrences(loadTasks(), "2026-10-13", "2026-10-13").find((x) => x.id === "sh2@2026-10-13").status === "open", "S …the next day stays open");
  const a = { ...shared, cancelMarks: { "*": { by: "dev-karin", name: "Karin", at: "2026-10-12T09:00:00.000Z" } }, cancelledAt: "2026-10-12T09:00:00.000Z", updatedAt: "2026-10-12T13:00:00.000Z" };
  const b = { ...shared, cancelMarks: { "*": { by: "dev-me", name: "Ich", at: "2026-10-12T11:00:00.000Z", lifted: true } }, updatedAt: "2026-10-12T05:00:00.000Z" };
  const m = mergeTaskReplicas(a, b);
  ok(m.cancelMarks["*"].lifted === true && !m.cancelledAt, "S own-device merge: the later lift wins over a newer replica's older call-off");
}

// ── B ──
console.log("── Geburtstage ──");
const { shownBirthdays } = await import("../src/app/lib/calendar-birthday-sources.ts");
localStorage.setItem("aregoland_contacts", JSON.stringify([{ deviceId: "dev-karin", displayName: "Karin", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" }]));
localStorage.setItem("aregoland_contact_notes", JSON.stringify({ "dev-karin": { birthday: "12.10.1983" } }));
localStorage.setItem("aregoland_calendar_birthdays", JSON.stringify([
  { id: "bd-old-import", name: "Karin (alt)", date: "10-12", contactId: "dev-karin", reminders: [] },
  { id: "bd-opa", name: "Opa Heinz", date: "10-03", year: 1951, reminders: [] },
]));
const shown = shownBirthdays();
const karin = shown.find((b) => b.contactId === "dev-karin");
ok(!!karin && karin.date === "10-12" && karin.year === 1983 && karin.id.startsWith("contact-"), "B the contact's note gives the birthday");
ok(!shown.some((b) => b.id === "bd-old-import"), "B an old imported copy of that contact stands back");
ok(shown.some((b) => b.id === "bd-opa"), "B a hand-entered birthday stays");
updateDayLayout((l) => ({ ...l, birthdays: { ...l.birthdays, show: false } }));
ok(shownBirthdays().length === 0, "B switched off → none");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
