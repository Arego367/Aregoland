/**
 * The receive bound of moment media (5988d, card 0 §0.134.8, card 11.9):
 * what `moment-media-receive.ts` still decided itself. `momentMediaNumbers` —
 * the stall time, its round and the small version's cap;
 * `decideMomentMediaReceive` — asked or not, photo, video, audio and an odd
 * kind, sizes below, at and above the value, at the default and odd, against
 * „Nie fragen" (infinite), „Immer fragen" (0), a negative and set values, on
 * mobile data or not, with videos on mobile data switched on or off.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text;
 * odd numbers as text) and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const T = (v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v);

export async function build() {
  const env = installEnv('moment-receive-rules-5988d');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/moment-receive-rules');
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

  add('numbers', 'momentMediaNumbers', {}, () => W.momentMediaNumbers());

  const MB = 1024 * 1024;
  const limits = [Infinity, 0, -1, 10 * MB, 200 * MB, -Infinity, NaN];
  const sizes = [0, 1, 2 * MB, 10 * MB, 10 * MB + 1, 200 * MB, 200 * MB + 1, NaN];
  for (const kind of ['photo', 'video', 'audio', 'file'] as const) {
    for (const asked of [false, true]) {
      for (const limit of limits) {
        for (const bytes of sizes) {
          for (const cellular of [false, true]) {
            for (const videoOnCellular of [false, true]) {
              const head = { kind: kind as 'photo', bytes, asked };
              const opts = { limit, cellular, videoOnCellular };
              add(`receive: ${kind}${asked ? ' asked' : ''}, ${T(bytes)} B, value ${T(limit)}, cellular ${cellular}, videos on cellular ${videoOnCellular}`,
                'decideMomentMediaReceive', { head: { ...head, bytes: T(bytes) }, opts: { ...opts, limit: T(limit) } }, () => W.decideMomentMediaReceive(head, opts));
            }
          }
        }
      }
    }
  }
  add('receive: no asked field', 'decideMomentMediaReceive', { head: { kind: 'video', bytes: 1 }, opts: { limit: 10, cellular: true, videoOnCellular: false } },
    () => W.decideMomentMediaReceive({ kind: 'video', bytes: 1 }, { limit: 10, cellular: true, videoOnCellular: false }));

  return {
    note: 'Moment media receive bound (5988d): every case is one function of moment-receive-rules.ts with its arguments (args, JSON text; odd numbers as text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('receive: video, 10485761 B, value 10485760, cellular false, videos on cellular false') !== '"size"') bad.push('moment-receive-rules: a medium above the value is taken');
  if (ret('receive: video, 1 B, value 10485760, cellular true, videos on cellular false') !== '"cellular"') bad.push('moment-receive-rules: a video comes in on mobile data unasked');
  if (ret('receive: photo, 2097152 B, value 0, cellular false, videos on cellular false') !== '"take"') bad.push('moment-receive-rules: a photo under „Immer fragen“ no longer counts against the default');
  return bad;
}
