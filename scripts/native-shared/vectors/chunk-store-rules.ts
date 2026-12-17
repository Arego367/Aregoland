/**
 * The incoming file store's rules beside its IndexedDB (5988c, card 0
 * §0.134.8): what `file-chunk-store.ts` still decided itself.
 * `finishParts` / `finishSize` — equal, below, above, zero, fractions and
 * `NaN`; `sweepTakes` — wanted, running, both and neither against fresh, just
 * stale, stale, ages missing, as text, `null` and a `NaN` now; `evictNext` /
 * `evictDrop` — nothing to free, enough freed, below, with parts left and
 * none, negative and odd numbers.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text;
 * odd numbers as text) and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const T = (v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v);

export async function build() {
  const env = installEnv('chunk-store-rules-5988c');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/chunk-store-rules');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args) ?? 'undefined', ret });
  };

  const pairs: Array<[number, number]> = [[0, 0], [3, 3], [2, 3], [4, 3], [1.5, 1.5], [1.5, 2], [NaN, 3], [3, NaN], [NaN, NaN], [-1, -1], [4194304000, 4194304000]];
  for (const [x, y] of pairs) {
    add(`parts: ${T(x)} of ${T(y)}`, 'finishParts', { have: T(x), partCount: T(y) }, () => W.finishParts(x, y));
    add(`size: ${T(x)} for ${T(y)}`, 'finishSize', { blobSize: T(x), size: T(y) }, () => W.finishSize(x, y));
  }

  const NOW = 1_800_000_000_000;
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const ages: Array<[string, unknown]> = [
    ['fresh', NOW - 1000], ['at the week', NOW - WEEK], ['just past the week', NOW - WEEK - 1], ['long ago', NOW - WEEK * 10],
    ['in the future', NOW + WEEK], ['zero', 0], ['missing', undefined], ['null', null], ['a text', '2020-01-01'], ['a flag', true],
  ];
  for (const wanted of [false, true]) {
    for (const live of [false, true]) {
      for (const [an, at] of ages) {
        add(`sweep: wanted ${wanted}, running ${live}, ${an}`, 'sweepTakes', { wanted, live, now: NOW, updatedAt: at ?? null }, () => W.sweepTakes(wanted, live, NOW, at));
      }
    }
  }
  add('sweep: now NaN', 'sweepTakes', { wanted: false, live: false, now: 'NaN', updatedAt: 0 }, () => W.sweepTakes(false, false, NaN, 0));

  const nums = [0, 1, 100, 4_200_000, 4_200_001, -5, 0.5, NaN];
  for (const toFree of nums) {
    for (const freed of nums) {
      for (const parts of [0, 1, 3, -1, NaN]) {
        add(`evict: ${T(toFree)} to free, ${T(freed)} freed, ${T(parts)} parts`, 'evictNext', { toFree: T(toFree), freed: T(freed), parts: T(parts) }, () => W.evictNext(toFree, freed, parts));
      }
    }
  }
  for (const parts of [0, 1, 3, -1, 0.5, NaN]) add(`drop: ${T(parts)} parts`, 'evictDrop', { parts: T(parts) }, () => W.evictDrop(parts));

  return {
    note: 'Incoming file store rules (5988c): every case is one function of chunk-store-rules.ts with its arguments (args, JSON text; odd numbers as text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('size: 2 for 3') !== 'false') bad.push('chunk-store-rules: a file short of its size counts as finished');
  if (ret('sweep: wanted true, running false, long ago') !== 'false') bad.push('chunk-store-rules: a wanted transfer is swept');
  if (ret('evict: 100 to free, 100 freed, 3 parts') !== '"stop"') bad.push('chunk-store-rules: eviction goes on past what was to free');
  return bad;
}
