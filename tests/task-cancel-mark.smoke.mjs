// 3372g — the cancel mark of a shared task (3300n). One rule for the apply
// side (tasks.ts) and the merge between own devices (tasks-sync.ts): a
// call-off sets `cancelledAt` (one-off, key "*") or `cancelledDates[date]`; a
// lift removes it, and an emptied date map goes away instead of staying `{}`.
// The rule is the core's (`tasks.rs` `cancel_mark_applied`): the apply side
// since 3897b (held equal by day-tasks.json), the merge since 4100 (part
// `sync`, held equal by day-sync.json) — checked here through the merge.
//
// Runs as:  npx tsx tests/task-cancel-mark.smoke.mjs

import { code } from "./harness/source-reader.mjs";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { CANCEL_MARK_ONE_OFF } = await import("../src/app/lib/task-cancel.ts");
const { mergeTaskReplicas } = await import("../src/app/lib/tasks-sync.ts");

const by = "dev-1", name = { first: "Mia" };
const T0 = "2026-10-17T07:00:00.000Z";
const off = { by, name, at: "2026-10-17T08:00:00.000Z" };
const lift = { by, name, at: "2026-10-17T09:00:00.000Z", lifted: true };
const base = { id: "t1", title: "Müll", done: false, updatedAt: T0 };
// The replica that carries the marks is the newer one; the merge applies them.
const withMarks = (task, marks, at) => mergeTaskReplicas(task, { ...task, updatedAt: at, cancelMarks: marks });

ok(CANCEL_MARK_ONE_OFF === "*", "the one-off key is \"*\"");

const a = withMarks(base, { "*": off }, off.at);
ok(a.cancelledAt === off.at, "one-off call-off sets cancelledAt");
ok(base.cancelledAt === undefined, "the input task is not changed");
const b = withMarks(a, { "*": lift }, lift.at);
ok(!("cancelledAt" in b), "one-off lift removes cancelledAt");
ok(b.title === "Müll" && b.id === "t1", "other fields stay");

const c = withMarks(base, { "2026-10-20": off }, off.at);
ok(c.cancelledDates?.["2026-10-20"] === off.at, "occurrence call-off sets cancelledDates[date]");
ok(c.cancelledAt === undefined, "an occurrence call-off does not cancel the whole task");
const d = withMarks(c, { "2026-10-27": off, "2026-10-20": lift }, lift.at);
ok(JSON.stringify(Object.keys(d.cancelledDates)) === '["2026-10-27"]', "a lift removes only its own date");
const e = withMarks(c, { "2026-10-20": lift }, lift.at);
ok(e.cancelledDates === undefined, "the last lift leaves no empty map");

ok(/"cancelMark"/.test(code("src/app/lib/tasks.ts")) && /fn cancel_mark_applied\(/.test(code("core/src/cards/day/tasks.rs")), "tasks.ts applies marks through the core's rule");
ok(/"taskMerge"/.test(code("src/app/lib/tasks-sync.ts")) && /cancel_mark_applied\(/.test(code("core/src/cards/day/sync.rs")), "tasks-sync.ts merges marks through the same rule in the core");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ntask-cancel-mark: all checks green");
