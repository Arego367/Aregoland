// Room tasks → calendar bridge on the core (card 5 5.53, 6.34d; cover 4024).
//
// The rules (colour, entry, ids) run in the core's part `rooms`; this smoke
// holds the adapter `calendar-room-tasks-bridge.ts` to what the calendar
// reads:
//
//   • an own and a child's room task as an all-day entry in member order
//   • no due date → no entry; no id → no list
//   • the record's own title and due date come back (a title the crossing
//     escaped is the sender's object, not the escaped copy)
//   • ids round-trip, a task id may hold `:`, the two kinds stay apart
//   • `from-constructor-1` is `teal` (the web once returned `Object` itself)
//
// Runs as:  npx tsx tests/room-tasks-bridge.smoke.mjs

// ── localStorage stand-in + browser globals (before the import) ──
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
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const B = await import("../src/app/lib/calendar-room-tasks-bridge.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const task = { id: "t1", title: "Müll rausbringen", dueDate: "2026-10-30", status: "open", assignedTo: ["me"] };
const space = { id: "s1", name: "Familie", color: "from-emerald-600 to-teal-500" };

// ── own entry ──
const ev = B.roomTaskToCalendarEvent({ task, space });
ok(JSON.stringify(ev) === JSON.stringify({ id: "room-task:s1:t1", title: "Müll rausbringen", date: "2026-10-30", startTime: "00:00", duration: "allday", reminder: "none", color: "green" }),
  "own room task → all-day entry in member order, house colour green");
ok(B.roomTaskToCalendarEvent({ task: { ...task, dueDate: "" }, space }) === null, "no due date → no entry");
ok(B.buildRoomTaskCalendarEvents("").length === 0, "no own id → no list");

// ── the record's own title and due date ──
const odd = { "\u0000u": 1 };
const kept = B.roomTaskToCalendarEvent({ task: { ...task, title: odd, dueDate: odd }, space });
ok(kept?.title === odd && kept?.date === odd, "title and due date are the record's own values, not the escaped copies");
let threw = false;
try { B.roomTaskToCalendarEvent({ task, space: null }); } catch (e) { threw = e instanceof TypeError; }
ok(threw, "a house that is null throws a TypeError, as the web did");

// ── child entry ──
const cev = B.childRoomTaskToCalendarEvent({ task, space: { ...space, color: "#ff0000" }, child: { childId: "c1" } });
ok(cev?.id === "room-task-child:c1:s1:t1" && cev?.color === "#ff0000", "child's room task → own id marker, hex colour as it is");

// ── ids ──
const id = B.makeRoomTaskEventId("s1", "task:with:colons");
ok(B.isRoomTaskEventId(id) && !B.isRoomTaskChildEventId(id), "own id is own, not a child's");
const p = B.parseRoomTaskEventId(id);
ok(p?.spaceId === "s1" && p?.taskId === "task:with:colons", "id round-trip with `:` in the task id");
const cid = B.makeRoomTaskChildEventId("c1", "s1", "t:2");
ok(!B.isRoomTaskEventId(cid) && B.parseRoomTaskEventId(cid) === null, "a child's id is no own id");
const cp = B.parseRoomTaskChildEventId(cid);
ok(cp?.childId === "c1" && cp?.spaceId === "s1" && cp?.taskId === "t:2", "child id round-trip");
ok(B.parseRoomTaskEventId("room-task::t") === null && B.parseRoomTaskChildEventId("room-task-child:c:s") === null, "broken ids → null");

// ── colour ──
ok(B.mapRoomGradientToCalendarColor("from-constructor-1") === "teal", "`from-constructor-1` → teal, never a function");
ok(B.mapRoomGradientToCalendarColor("from-indigo-600 to-violet-500") === "purple" && B.mapRoomGradientToCalendarColor(undefined) === "teal", "gradient table and fallback");

console.log(failed === 0 ? "\nAll green." : `\n${failed} red.`);
process.exit(failed === 0 ? 0 : 1);
