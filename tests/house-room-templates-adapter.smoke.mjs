// 4013f — a house's task templates and the room-task aggregator run on the
// core (card 6 part 6f): `room-task-templates.ts` and
// `room-tasks-aggregator.ts` are the adapters. This drives the real adapters
// over the real core, with the web's own ids, calendar and identity.
//
//   1 creating, editing and replacing a template fire the change event; an edit that finds nothing does not
//   2 applying a template makes tasks with drawn ids, local due dates, role assignees and reward points
//   3 my open tasks over the houses, sorted by due date (none last)
//   4 my child's tasks come back with the caller's own child object
//
// MUTANT (tests/mutants/tests/house-room-templates-adapter.smoke.mjs.patch):
// the aggregator hands back the child's place instead of the child → ✗ 4.
//
// Lauf: npx tsx tests/house-room-templates-adapter.smoke.mjs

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
globalThis.dispatchEvent = (e) => { events.push(`${e.type} ${JSON.stringify(e.detail ?? null)}`); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const T = await import("../src/app/lib/room-task-templates.ts");
const A = await import("../src/app/lib/room-tasks-aggregator.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-fam", S2 = "space-club";
const F = "f1f1f1f1f1f1f1f1f1f1f1f1", K = "e5e5e5e5e5e5e5e5e5e5e5e5";
localStorage.setItem("aregoland_spaces", JSON.stringify([
  { id: S, name: "Familie", template: "family", founderId: F, members: [{ deviceId: F, role: "founder" }, { deviceId: K, role: "Kind" }] },
  { id: S2, name: "Verein", founderId: K, members: [{ deviceId: K, role: "founder" }] },
]));

// 1
events.length = 0;
const t = T.createTemplate(S, { name: "Woche", items: [{ title: "Müll", relativeDueDays: 2, defaultAssigneeRole: "Kind", defaultRewardPoints: 4.9 }, { title: "Ohne", extra: 1 }], createdBy: F });
ok(typeof t.id === "string" && t.id.length === 36 && t.items[1].extra === undefined, "1 a template is made with a drawn id, its items cleaned", JSON.stringify(t));
T.updateTemplate(S, t.id, { name: "Neu" });
T.updateTemplate(S, "nope", { name: "x" });
T.replaceTemplates(S2, []);
ok(events.filter((e) => e.startsWith("aregoland:room-task-templates-changed")).length === 3 && events[0].includes(`"spaceId":"${S}"`), "1 three saves, three events; an edit that finds nothing fires none", events.join(" | "));

// 2
const out = T.instantiateTemplate(S, t.id, { anchorDate: "2026-10-30", createdBy: F });
ok(out.count === 2 && out.tasks[0].dueDate === "2026-11-01" && JSON.stringify(out.tasks[0].assignedTo) === JSON.stringify([K]) && out.tasks[0].rewardPoints === 4, "2 the template's tasks: local due date, role assignee, reward points", JSON.stringify(out.tasks[0]));
ok(out.tasks[0].id !== out.tasks[1].id && out.tasks[1].assignedTo.length === 0, "2 each task its own id, an item without a role unassigned");

// 3
localStorage.setItem(`aregoland_room_tasks_${S2}`, JSON.stringify([{ id: "v", spaceId: S2, title: "Verein", assignedTo: [K], status: "open", dueDate: "2026-10-31", createdAt: "2026-10-21T00:00:00.000Z" }]));
const mine = A.loadMyAssignedRoomTasks(K);
ok(mine.map((e) => e.task.title).join() === "Verein,Müll" && mine[0].space.name === "Verein", "3 my open tasks over the houses, by due date", mine.map((e) => `${e.task.title}@${e.task.dueDate}`).join());

// 4
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: K, displayName: "Kim" }]));
const kids = A.loadChildrenAssignedRoomTasks(F);
ok(kids.length === 1 && kids[0].child && kids[0].child.childId === K && kids[0].child.displayName === "Kim" && kids[0].items.length === 1, "4 my child's tasks with the child object", JSON.stringify(kids.map((b) => b.child)));
const flat = A.loadChildrenAssignedRoomTasksFlat(F);
ok(flat.length === 1 && flat[0].child === kids[0].child || (flat.length === 1 && flat[0].child.childId === K), "4 the flat list carries the child too");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
