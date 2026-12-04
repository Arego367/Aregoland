// Erledigte Aufgaben → Kalender-Bridge (Forgejo #63).
//
// Sichert die Schnappschuss-Quelle für „erledigte Aufgaben am Erledigungstag
// im Kalender" ab (calendar-done-tasks-bridge.ts):
//
//   • einmalige Done-Aufgabe → Event am lokalen completedAt-Tag (NICHT am dueDate)
//   • Altbestand ohne completedAt → Rückfall updatedAt
//   • offene Aufgabe → kein Event
//   • Serie → ein Event je completedDates-Eintrag mit Zähler > 0
//   • Sub-Aufgabe (parentTaskId) → kein Event
//   • Bereichs-Filter greift
//   • Event-ID-Roundtrip (auch mit `:` in der Task-ID)
//
// Läuft als:  npx tsx tests/done-tasks-bridge.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  buildDoneTaskCalendarEvents,
  isDoneTaskEventId,
  parseDoneTaskEventId,
} = await import("../src/app/lib/calendar-done-tasks-bridge.ts");
const { TASKS_KEY } = await import("../src/app/lib/tasks.ts");
const { toDateStr } = await import("../src/app/lib/calendar-grid.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// Lokale Kalendertage als Anker — Zeitstempel mittags (12:00 lokal), damit die
// UTC-Umrechnung in keiner Zeitzone das Datum kippt.
const localDay = (offset) => {
  const n = new Date();
  return toDateStr(new Date(n.getFullYear(), n.getMonth(), n.getDate() + offset));
};
const noonStamp = (isoDay) => new Date(`${isoDay}T12:00:00`).toISOString();

const D0 = localDay(0), D1 = localDay(-1), D5 = localDay(-5), D10 = localDay(-10);
const OLD = "2026-01-01T00:00:00.000Z";

function seed(tasks) {
  store.clear();
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
}

// ── ID-Roundtrip ──
// The core builds the id (`done-task:<date>:<taskId>`); the views read it.
const id = `done-task:${D1}:task:with:colons`;
ok(isDoneTaskEventId(id), "Bridge-ID wird als solche erkannt");
const parsed = parseDoneTaskEventId(id);
ok(parsed?.taskId === "task:with:colons" && parsed?.date === D1, "ID-Roundtrip auch mit `:` in der Task-ID");
ok(parseDoneTaskEventId("room-task:x:y") === null, "fremde IDs werden nicht geparst");

// ── Einmalige Done-Aufgabe: Erledigungstag, nicht dueDate ──
seed([{ id: "T1", title: "Steuer", status: "done", dueDate: D10, completedAt: noonStamp(D1), createdAt: OLD, updatedAt: OLD }]);
let evs = buildDoneTaskCalendarEvents(D10, D0);
ok(evs.length === 1 && evs[0].date === D1, "Done-Aufgabe hängt am completedAt-Tag, nicht am dueDate");
ok(evs[0].duration === "allday" && evs[0].reminder === "none", "virtuelles Event ist allday ohne Erinnerung");
ok(evs[0].id === `done-task:${D1}:T1` && parseDoneTaskEventId(evs[0].id)?.taskId === "T1", "die ID des Kerns liest sich zurück");

// ── Altbestand ohne completedAt: Rückfall updatedAt ──
seed([{ id: "T2", title: "Alt", status: "done", createdAt: OLD, updatedAt: noonStamp(D5) }]);
evs = buildDoneTaskCalendarEvents(D10, D0);
ok(evs.length === 1 && evs[0].date === D5, "ohne completedAt greift der updatedAt-Rückfall");
seed([{ id: "T2b", title: "Ohne", status: "done", dueDate: D5 }]);
ok(buildDoneTaskCalendarEvents(D10, D0).length === 0, "ganz ohne Zeitstempel → kein Erledigungstag (auch nicht am dueDate)");

// ── Offene Aufgabe: kein Event ──
seed([{ id: "T3", title: "Offen", status: "open", createdAt: OLD, updatedAt: noonStamp(D1) }]);
ok(buildDoneTaskCalendarEvents(D10, D0).length === 0, "offene Aufgabe erzeugt kein Event");

// ── Serie: ein Event je abgehaktem Vorkommen ──
seed([{ id: "T4", title: "Ozempic", status: "open", dueDate: D10, recurrence: "FREQ=DAILY", createdAt: OLD, updatedAt: OLD, completedDates: { [D5]: 1, [D1]: 2 } }]);
evs = buildDoneTaskCalendarEvents(D10, D0);
ok(evs.length === 2 && evs.some((e) => e.date === D5) && evs.some((e) => e.date === D1), "Serie: Event je completedDates-Eintrag");

// ── Sub-Aufgabe: kein Event ──
seed([{ id: "T5", title: "Sub", status: "done", parentTaskId: "P", completedAt: noonStamp(D1), createdAt: OLD, updatedAt: OLD }]);
ok(buildDoneTaskCalendarEvents(D10, D0).length === 0, "Sub-Aufgabe erzeugt kein Event");

// ── Listen-Aufgabe: kein Event (bleibt in ihrer Listen-Bubble sichtbar) ──
seed([{ id: "T5b", title: "Milch", status: "done", listId: "L1", completedAt: noonStamp(D1), createdAt: OLD, updatedAt: OLD }]);
ok(buildDoneTaskCalendarEvents(D10, D0).length === 0, "Listen-Aufgabe erzeugt kein Event");

// ── Geteilte Aufgabe: setLocalMemberStatus stempelt completedAt ──
{
  const { setLocalMemberStatus, applyReceivedInvite } = await import("../src/app/lib/tasks.ts");
  seed([{ id: "T5c", title: "Geteilt", status: "open", invitedBy: "I1", createdAt: OLD, updatedAt: OLD,
    invitedMembers: [{ deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD }] }]);
  const done = setLocalMemberStatus("T5c", "M1", "Ich", "done");
  ok(!!done?.completedAt, "setLocalMemberStatus(done) stempelt completedAt");
  // Sender-Inhalts-Edit (neuerer Stempel, ohne completedAt) darf den Anker nicht löschen
  const merged = applyReceivedInvite(
    { id: "T5c", title: "Geteilt umbenannt", status: "open", invitedBy: "I1", createdAt: OLD,
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      invitedMembers: [{ deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD }] },
    "M1", "Ich", "I1",
  );
  ok(merged?.status === "done" && merged?.completedAt === done?.completedAt,
    "Sender-Edit erhält eigenen Done-Status UND completedAt-Anker");
}

// ── Bereichs-Filter ──
seed([{ id: "T6", title: "Außerhalb", status: "done", completedAt: noonStamp(D10), createdAt: OLD, updatedAt: OLD }]);
ok(buildDoneTaskCalendarEvents(D5, D0).length === 0, "Erledigungstag außerhalb des Bereichs → kein Event");

console.log(failed === 0 ? "\nAlle Tests grün." : `\n${failed} Test(s) rot.`);
process.exit(failed === 0 ? 0 : 1);
