// A point that reads source text, config or this machine instead of running
// the thing — it reports, it does not stop (A28, cover sheet 2457f).
//
// WHY: a run that measures behaviour blocks the delivery (Doku/Work/App-Checks.md,
// column Gate). Some of those runs carry a few points that only grep the
// source or read the machine they run on. Code can pass such a point and do the
// wrong thing, or fail it and do the right thing — so its red is a warning:
// printed here, collected by the gate from $GATE_WARNPUNKTE, and handed to
// whoever brought the change. The run's exit code stays the behaviour's alone.
//
// USE: in place of the test's own `ok(cond, name)` for exactly those points:
//     import { warnPoint } from "./gate-warn-point.mjs";
//     warnPoint(/lazy\(/.test(src), "App.tsx still loads the screen lazily");
// It returns `cond`, so a point that later code relies on can still branch on
// it. Outside the gate ($GATE_WARNPUNKTE unset) it only prints. In a Playwright
// spec the process is a worker, not the spec — pass the spec's path as the
// third argument: `warnPoint(cond, name, "tests/x.spec.ts")`.
import { appendFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
let gezaehlt = 0;

export function warnPoint(cond, name, datei = undefined) {
  if (cond) return true;
  gezaehlt++;
  datei ??= process.argv[1] ? relative(ROOT, resolve(process.argv[1])) : "(unknown test)";
  console.log(`  WARN-POINT: ${name}`);
  const ziel = process.env.GATE_WARNPUNKTE;
  if (ziel) {
    try {
      appendFileSync(ziel, `${datei}\t${String(name).replace(/[\t\n]+/g, " ")}\n`);
    } catch {
      /* the gate's file is gone — the line above stands in the log */
    }
  }
  return false;
}

/** How many warning points were red in this run — for a test's own summary line. */
export const warnPointsRed = () => gezaehlt;
