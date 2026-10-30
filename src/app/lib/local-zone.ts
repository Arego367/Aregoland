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

/** Minutes east of UTC at the instant `t` (`getTimezoneOffset` counts west). */
function offsetAt(t: number): number {
  return -new Date(t).getTimezoneOffset();
}

export type ZoneTable = Array<[number, number]>;

/** The offsets that hold between `from` and `to` (both instants, ms). */
export function localZoneTable(from: number, to: number): ZoneTable {
  let prev = offsetAt(from);
  const out: ZoneTable = [[from, prev]];
  for (let t = from + HOUR_MS; t <= to + HOUR_MS; t += HOUR_MS) {
    const o = offsetAt(t);
    if (o === prev) continue;
    let lo = t - HOUR_MS;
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
