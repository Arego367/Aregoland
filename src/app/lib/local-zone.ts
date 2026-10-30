/**
 * The device's time zone as a table the core can read (card 5 reminders,
 * 4021): from which instant on which offset holds — `[utcMs, minutes east]`,
 * the first row from `from`, one row per change up to `to`.
 *
 * The core plans reminders at local wall-clock times („1 Tag vorher, 09:00")
 * and has no zone database of its own; with this table it does what the
 * engine's `Date` does — the local fields of an instant, and a wall-clock time
 * back to an instant, a skipped or repeated time read with the offset from
 * before the change (ECMA-262 LocalTZA, as V8 does). Only the platform knows
 * the zone, so the platform measures it: every hour probed, a change found to
 * the millisecond.
 */

const HOUR_MS = 3_600_000;

/**
 * Minutes east of UTC at the instant `t`, as the local getters read it — from
 * the local fields, not `getTimezoneOffset`, which cuts an old local mean
 * time (Berlin before 1893: +0:53:28) to whole minutes while the getters keep
 * its seconds.
 */
function offsetAt(t: number): number {
  const d = new Date(t);
  const u = new Date(0);
  u.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate());
  u.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  return (u.getTime() - t) / 60_000;
}

export type ZoneTable = Array<[number, number]>;

/**
 * The offsets that hold between `from` and `to` (both instants, ms), probed
 * every `step` (an hour; a day where years are measured — two changes within
 * one step would be missed, no zone has them).
 */
export function localZoneTable(from: number, to: number, step = HOUR_MS): ZoneTable {
  let prev = offsetAt(from);
  const out: ZoneTable = [[from, prev]];
  for (let t = from + step; t <= to + step; t += step) {
    const o = offsetAt(t);
    if (o === prev) continue;
    let lo = t - step;
    let hi = t;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (offsetAt(mid) === prev) lo = mid;
      else hi = mid;
    }
    out.push([hi, offsetAt(hi)]);
    prev = offsetAt(hi);
  }
  return out;
}

/** How far the reminder plan reaches: two days back, a little over a year ahead. */
const BACK_MS = 2 * 86_400_000;
const AHEAD_MS = 400 * 86_400_000;

let cached: { key: string; table: ZoneTable } | null = null;

/**
 * The table around `now` for the reminder plan. Measured once per day and
 * zone (its name, and the offsets now and a half year on for an environment
 * without zone names).
 */
export function reminderZoneTable(now: number): ZoneTable {
  const day = Math.floor(now / 86_400_000);
  let name = '';
  try { name = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* without Intl */ }
  const key = `${day}|${name}|${offsetAt(now)}|${offsetAt(now + 182 * 86_400_000)}`;
  if (cached?.key === key) return cached.table;
  const from = day * 86_400_000 - BACK_MS;
  const table = localZoneTable(from, from + BACK_MS + AHEAD_MS);
  cached = { key, table };
  return table;
}

const DAY_MS = 86_400_000;

/**
 * The table for the .ics reader (4022): the UTC times a file names lie
 * between `lo` and `hi` (any year — an old export reaches back decades);
 * measured per day, coarser for a span of centuries (at most 200 000
 * probes, a step stays far below the half year between two changes).
 */
export function icsZoneTable(lo: number, hi: number): ZoneTable {
  const from = lo - 2 * DAY_MS;
  const to = hi + 2 * DAY_MS;
  return localZoneTable(from, to, Math.max(DAY_MS, Math.ceil((to - from) / 200_000)));
}
