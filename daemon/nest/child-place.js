// A child's place on a guardian's Nest — the disk says no time (5673, plan 5593c task 6 of 6).
//
// The guardian is root on the host and reads the place's folder. Whatever
// the place writes (a mail row, a body, the database's journal) would leave
// its moment in the file times. So every CHILD_TIME_TICK_MS all files and
// folders of a child's place get the same time: the start of the current
// CHILD_TIME_ROUND_MS round. Every file is touched every tick, changed or not,
// so the change time (which no one can set) names only the last tick, the
// same for all files. A write shows on disk for at most one tick; what root
// can still watch is the live moment (the network, inotify) — that is the
// cover traffic of task 5674, not the disk's.

import { readdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

/** File times show only the start of this round. */
export const CHILD_TIME_ROUND_MS = 60 * 60 * 1000;
/** How often the times are laid again. */
export const CHILD_TIME_TICK_MS = 60 * 1000;
const MAX_ENTRIES = 200_000;

/** Lays every file and folder under `dir` (and `dir` itself) to the round's start. Answers how many. */
export function flattenTimes(dir, { now = Date.now(), roundMs = CHILD_TIME_ROUND_MS } = {}) {
  const t = Math.floor(now / roundMs) * roundMs / 1000;
  let n = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (n >= MAX_ENTRIES) return;
      const p = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      if (e.isDirectory() || e.isFile()) { try { utimesSync(p, t, t); n++; } catch { /* gone meanwhile */ } }
    }
  };
  walk(dir);
  try { utimesSync(dir, t, t); n++; } catch { /* none */ }
  return n;
}

/** Runs `flattenTimes(dir)` now and every tick. `{ stop() }`. */
export function startTimeFlattener(dir, { tickMs = CHILD_TIME_TICK_MS, roundMs = CHILD_TIME_ROUND_MS, now = () => Date.now() } = {}) {
  const run = () => { try { flattenTimes(dir, { now: now(), roundMs }); } catch { /* next tick */ } };
  run();
  const timer = setInterval(run, tickMs);
  timer.unref?.();
  return { run, stop() { clearInterval(timer); } };
}
