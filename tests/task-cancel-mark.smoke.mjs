// 3372g — the cancel mark of a shared task (task-cancel.ts, 3300n). One pure
// rule used by tasks.ts (apply) and tasks-sync.ts (merge): a call-off sets
// `cancelledAt` (one-off, key "*") or `cancelledDates[date]`; a lift removes
// it, and an emptied date map goes away instead of staying `{}`. Since 3897b
// the apply side runs in the core (`tasks.rs` `cancel_mark_applied`, held
// equal by day-tasks.json); the merge between own devices keeps this file
// until it moves too (card 5 part 6).
//
// Runs as:  npx tsx tests/task-cancel-mark.smoke.mjs

import { code } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const { withCancelMarkApplied, CANCEL_MARK_ONE_OFF } = await import("../src/app/lib/task-cancel.ts");

const by = "dev-1", name = { first: "Mia" };
const off = { by, name, at: "2026-10-17T08:00:00.000Z" };
const lift = { by, name, at: "2026-10-17T09:00:00.000Z", lifted: true };
const base = { id: "t1", title: "Müll", done: false };

ok(CANCEL_MARK_ONE_OFF === "*", "the one-off key is \"*\"");

const a = withCancelMarkApplied(base, "*", off);
ok(a.cancelledAt === off.at, "one-off call-off sets cancelledAt");
ok(base.cancelledAt === undefined, "the input task is not changed");
const b = withCancelMarkApplied(a, "*", lift);
ok(!("cancelledAt" in b), "one-off lift removes cancelledAt");
ok(b.title === "Müll" && b.id === "t1", "other fields stay");

const c = withCancelMarkApplied(base, "2026-10-20", off);
ok(c.cancelledDates?.["2026-10-20"] === off.at, "occurrence call-off sets cancelledDates[date]");
ok(c.cancelledAt === undefined, "an occurrence call-off does not cancel the whole task");
const d = withCancelMarkApplied(withCancelMarkApplied(c, "2026-10-27", off), "2026-10-20", lift);
ok(JSON.stringify(Object.keys(d.cancelledDates)) === '["2026-10-27"]', "a lift removes only its own date");
const e = withCancelMarkApplied(c, "2026-10-20", lift);
ok(e.cancelledDates === undefined, "the last lift leaves no empty map");

ok(/"cancelMark"/.test(code("src/app/lib/tasks.ts")) && /fn cancel_mark_applied\(/.test(code("core/src/cards/day/tasks.rs")), "tasks.ts applies marks through the core's copy of this rule");
ok(/withCancelMarkApplied\(/.test(code("src/app/lib/tasks-sync.ts")), "tasks-sync.ts merges marks through this rule");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ntask-cancel-mark: all checks green");
