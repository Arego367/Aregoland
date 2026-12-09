/**
 * The own-device sync's start caps (5985d, card 0 §0.134.8, start module):
 * `device-sync-start.ts` — whether the first snapshot may be asked again
 * over the asks so far (around the cap of 40, fractions, negatives), the
 * start retry's delay over pairing / armed / the count so far (around the
 * cap of 12), whether the first-snapshot marker is set over stored texts
 * (none, the mark, near misses), and the mark itself. Each answer as JSON
 * text.
 */
import { installEnv } from './env';

const ASKS = [-1, 0, 1, 2, 38, 39, 39.5, 40, 40.5, 41, 100, 1e9];
const COUNTS = [-1, 0, 1, 10, 11, 11.5, 12, 12.5, 13, 99];
const TEXTS: Array<string | null> = [null, '', '1', '0', ' 1', '1 ', '01', 'true', '"1"', '1.0', 'one', '١'];

export async function build() {
  const env = installEnv('device-sync-start-5985d');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  const { initialMayAsk, startRetryDelay, initialMarked, initialMark } = await import('../../../src/app/lib/device-sync-start');
  const asks = ASKS.map((n) => ({ asks: n, may: JSON.stringify(initialMayAsk(n)) }));
  const retry: Array<{ pairing: boolean; armed: boolean; count: number; delay: string }> = [];
  for (const pairing of [false, true]) for (const armed of [false, true]) for (const count of COUNTS) {
    retry.push({ pairing, armed, count, delay: JSON.stringify(startRetryDelay(pairing, armed, count)) });
  }
  const marked = TEXTS.map((text) => ({ text, marked: JSON.stringify(initialMarked(text)) }));
  return {
    about: "the own-device sync's start caps (5985d, card 0 §0.134.8): device-sync-start.ts",
    asks,
    retry,
    marked,
    mark: JSON.stringify(initialMark()),
    sources: ['src/app/lib/device-sync-start.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.asks.some((a) => a.may === 'false')) bad.push('device-sync-start: the cap never holds');
  if (!doc.retry.some((r) => r.delay !== 'null')) bad.push('device-sync-start: the start retry never arms');
  if (!doc.marked.some((m) => m.marked === 'true')) bad.push('device-sync-start: the marker is never set');
  return bad;
}
