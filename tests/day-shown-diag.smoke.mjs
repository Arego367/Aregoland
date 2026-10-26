// 3634 — the day probe says what lies on the device and what the view hides
// (day-shown-diag.ts).
//
// THE FINDING (support #136, 23.10.): „Mir fehlen Termine und Aufgaben" — the
// recording held only connection lines and the reminder plan; nothing said
// whether a missing entry was not on the device or hidden by a view rule.
//
// HOLDS:
//   M1  a house appointment whose layer is off is counted as houseLayerOff
//   M2  an appointment set only for others is counted as forOthers
//   M3  an open free task due on a later day is counted as dueLater
//   M4  the same text is written once; a changed count is written again
//
// Counter-check: `else if (!layer.visible) houseOff += 1;` → `houseOff += 0`
//   -> M1 turns red. Since 3897a the count lines run in the core (card 5,
//   `core/src/cards/day/frame.rs`); „set only for others" is the event
//   store's `organizerAttending: false` there.
//
// Runs as:  npx tsx tests/day-shown-diag.smoke.mjs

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

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { calendarShownText, dayTasksShownText, logShownOnce } = await import("../src/app/lib/day-shown-diag.ts");
const diag = await import("../src/app/lib/diagnostics.ts");

let fails = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  got: ${got}`}`); if (!ok) fails += 1; };

const cal = calendarShownText({
  events: [{ id: "a" }, { id: "b", organizerAttending: false }],
  spaceEvents: [{ spaceId: "h1" }, { spaceId: "h1" }, { spaceId: "h2" }, { spaceId: "h3" }],
  layers: [{ spaceId: "h1", visible: false }, { spaceId: "h2", visible: true }],
  invitations: [{ myStatus: "declined" }, { myStatus: "accepted" }],
});
check("M1 house layer off", / houseLayerOff=2 /.test(cal) && / houseNoLayer=1 /.test(cal) && / layersOff=1\/2 /.test(cal), cal);
check("M2 for others", / forOthers=1 /.test(cal) && /^own=2 /.test(cal), cal);

const day = dayTasksShownText({
  tasks: [
    { status: "open", dueDate: "2026-10-30" },
    { status: "open", dueDate: "2026-10-20" },
    { status: "open", dueDate: "2026-10-30", listId: "L" },
    { status: "done" },
    { status: "snoozed" },
  ],
  lists: 1,
  today: "2026-10-23",
});
check("M3 due later", / dueLater=1 /.test(day) && /^tasks=5 open=3 done=1 snoozed=1 /.test(day), day);

diag.setProbeEnabled("day", true);
const before = diag.probeCount("day");
logShownOnce("day tasks shown", day);
logShownOnce("day tasks shown", day);
const once = diag.probeCount("day") - before;
logShownOnce("day tasks shown", day.replace("lists=1", "lists=2"));
const twice = diag.probeCount("day") - before;
check("M4 once per text", once === 1 && twice === 2, `${once}/${twice}`);

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all green");
