// 4013g — the timetable's view per plan runs on the core (card 11's part
// `groupTimetable`, card 6 part 6g): `timetableView`, `setTimetableView` and
// `forgetViews` in `group-timetable.ts` are adapters. This drives them over the
// real core, also through a plan's removal.
//
//   1 no choice reads as the timeline; a chosen view reads back; the timeline drops the entry
//   2 every set fires the view event, stored or not
//   3 a plan that goes takes its view along (the group's clean-up)
//
// MUTANT (tests/mutants/tests/circle-timetable-view-adapter.smoke.mjs.patch):
// the adapter no longer forgets the views of plans that went → ✗ 3.
//
// Lauf: npx tsx tests/circle-timetable-view-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
const events = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const T = await import("../src/app/lib/group-timetable.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

// 1
ok(T.timetableView("p-1") === "timeline", "1 no choice: the timeline");
ok(T.setTimetableView("p-1", "week") && T.timetableView("p-1") === "week", "1 a chosen view reads back");
T.setTimetableView("p-1", "timeline");
ok(T.timetableView("p-1") === "timeline" && localStorage.getItem("aregoland_timetable_view") === "{}", "1 the timeline drops the entry", localStorage.getItem("aregoland_timetable_view"));

// 2
events.length = 0;
T.setTimetableView("p-2", "pictures");
ok(events.filter((e) => e === T.VIEW_EVENT).length === 1, "2 the view event fires on a set", events.join(","));

// 3
const plan = T.createTimetablePlan("group-g1", "Kim", { deviceId: "me" });
ok(plan && typeof plan.id === "string", "3 a plan is made", JSON.stringify(plan)?.slice(0, 80));
T.setTimetableView(plan.id, "week");
ok(T.timetableView(plan.id) === "week", "3 … with a chosen view");
T.removeGroupTimetableLocal("group-g1");
await new Promise((r) => setTimeout(r, 0));
ok(T.timetableView(plan.id) === "timeline" && T.timetableView("p-2") === "pictures", "3 the group's clean-up takes the plan's view along, the other stays", localStorage.getItem("aregoland_timetable_view"));

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
