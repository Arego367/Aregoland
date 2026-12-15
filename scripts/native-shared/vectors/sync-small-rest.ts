/**
 * The small rest of the device sync (5985j, card 0 §0.134.8): what the web
 * still decided itself beside the core —
 *
 *   * `device-sync-clock.ts` `clampFutureMs`: a stamp more than 5 minutes
 *     ahead of now becomes now, also for numbers JSON cannot carry (NaN,
 *     ±Infinity on either side) and fractional ones;
 *   * `device-sync-tombstones.ts`: a deletion note with an empty id or a stamp
 *     that is no finite number is not kept (one and many), and whether an
 *     entry stamped so is a resurrection;
 *   * `chat-read-sync.ts`: the mark's debounce and the `seen` wake's wait
 *     (one per 15 s).
 *
 * Numbers are written as `String(n)`; notes as their distance before the
 * run's clock in seconds, so the file does not move with the day.
 */
import { installEnv } from './env';

const SEC = 1000;
const ODD = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

export async function build() {
  const env = installEnv('sync-small-rest-5985j');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const C = await import('../../../src/app/lib/device-sync-clock');
  const T = await import('../../../src/app/lib/device-sync-tombstones');
  const R = await import('../../../src/app/lib/chat-read-sync');
  const base = Date.now();
  const S = (n: number) => String(n);
  const MIN = 60 * SEC;
  const offsets = [0, 1, 5 * MIN, 5 * MIN + 1, 5 * MIN + 0.5, -10 * MIN, 365 * 24 * 60 * MIN];
  const clamp: Array<{ ms: string; now: string; answer: string }> = [];
  const nows: number[] = [base, base + 0.75, ...ODD];
  for (const now of nows) {
    const mss = Number.isFinite(now) ? [...offsets.map((o) => now + o), ...ODD, 0, -1] : [base, ...ODD, 0];
    for (const ms of mss) {
      clamp.push({
        ms: Number.isFinite(ms) && Number.isFinite(now) ? S(ms - now) + ' from now' : S(ms),
        now: Number.isFinite(now) ? (now === base ? 'now' : S(now - base) + ' after now') : S(now),
        answer: (() => { const a = C.clampFutureMs(ms, now); return Number.isFinite(a) && Number.isFinite(now) ? S(a - now) + ' from now' : S(a); })(),
      });
    }
  }
  const at = (secAgo: number) => base - secAgo * SEC;
  const marks: Array<[string, string, number | string]> = [
    ['contact', 'c-1', 10], ['contact', '', 11], ['contact', 'c-2', 'NaN'], ['contact', 'c-3', 'Infinity'],
    ['contact', 'c-4', '-Infinity'], ['task', 't-1', 20], ['task', 't-1', 30], ['task', 't-2', 0.5],
  ];
  const num = (v: number | string) => (typeof v === 'string' ? Number(v) : at(v));
  for (const [pot, id, when] of marks) T.markTombstone(pot, id, num(when));
  const many: Array<[string, string[], number | string]> = [
    ['note', ['n-1', '', 'n-2'], 40], ['note', ['n-3'], 'NaN'], ['note', ['n-4'], 'Infinity'], ['note', ['', 'n-1'], 50], ['note', ['n-2'], 5],
  ];
  for (const [pot, ids, when] of many) T.markTombstones(pot, ids, num(when));
  const ids: Array<[string, string]> = [
    ['contact', 'c-1'], ['contact', ''], ['contact', 'c-2'], ['contact', 'c-3'], ['contact', 'c-4'], ['task', 't-1'], ['task', 't-2'],
    ['note', 'n-1'], ['note', 'n-2'], ['note', 'n-3'], ['note', 'n-4'], ['note', ''], ['nope', 'x'],
  ];
  const notes = ids.map(([pot, id]) => {
    const a = T.tombstonedAt(pot, id);
    return { pot, id, secondsAgo: a > 0 ? (base - a) / SEC : null };
  });
  const stamps: Array<number | string> = [0, 5, 10, 15, 60, 'NaN', 'Infinity', '-Infinity'];
  const resurrection = ids.flatMap(([pot, id]) => stamps.map((ts) => ({ pot, id, ts: S(typeof ts === 'string' ? Number(ts) : ts), answer: T.isResurrection(pot, id, num(ts)) })));
  const seen = [0, 1, 14_999, 15_000, 15_001, 30_000, -5_000].flatMap((after) => [0, 2_000].map((last) => ({ last, after, wait: S(R.seenWakeWait(base - last, base - last + after)) })));
  return {
    about: 'the small rest of the device sync (5985j, card 0 §0.134.8): clamp, deletion-note guards, read-mark timings',
    clamp,
    marks: marks.map(([pot, id, when]) => ({ pot, id, at: typeof when === 'string' ? when : `${when} s ago` })),
    many: many.map(([pot, ids2, when]) => ({ pot, ids: ids2, at: typeof when === 'string' ? when : `${when} s ago` })),
    notes,
    resurrection,
    markDebounceMs: R.markDebounceMs(),
    seen,
    sources: ['src/app/lib/device-sync-clock.ts', 'src/app/lib/device-sync-tombstones.ts', 'src/app/lib/chat-read-sync.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  if (doc.notes.find((n) => n.id === 'c-2')?.secondsAgo !== null) bad.push('sync-small-rest: a note stamped NaN is kept');
  if (doc.notes.find((n) => n.id === '')?.secondsAgo !== null) bad.push('sync-small-rest: a note without id is kept');
  if (!doc.clamp.some((c) => c.ms === 'Infinity' && c.answer === '0 from now')) bad.push('sync-small-rest: an endless stamp is not brought to now');
  if (doc.markDebounceMs !== 1500) bad.push('sync-small-rest: the mark debounce moved');
  return bad;
}
