/**
 * The preview reduction and the storage-pressure plan (5988b, card 0
 * §0.134.8): what `media-mirror-reduce.ts` still decided itself.
 * `mirrorOrigins` — the chat origins and their categories; `mirrorStart` /
 * `mirrorDevice` — leave and the confirmed preview device (no identity, the
 * list not loaded, this device not in it, each mode); `sourceWanted` — none,
 * one and many own cloud copies; `reducePick` — both ways over chat, diary
 * and Nest with every fact on and off and odd kinds; `cacheStep` — nothing to
 * free, enough freed, below, a device unknown, the cloud's answer yes, no and
 * not asked yet, odd numbers; `pressureNext` — every step of the plan with
 * and without a limit, near or not, missing numbers, freed below, at and above
 * what was to go, with and without leave; `noticeGate` — every pair.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('media-pressure-rules-5988b');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/media-pressure-rules');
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

  add('origins', 'mirrorOrigins', {}, () => W.mirrorOrigins());
  add('origins again', 'mirrorOrigins', {}, () => W.mirrorOrigins());

  for (const allowed of [true, false]) add(`start: ${allowed}`, 'mirrorStart', { allowed }, () => W.mirrorStart(allowed));

  for (const identity of [true, false]) {
    for (const listed of [true, false]) {
      for (const found of [true, false]) {
        for (const mode of ['mirror', 'keep', 'store', '', 'Mirror', null]) {
          const f = { identity, listed, found, mode };
          add(`device: ${JSON.stringify(f)}`, 'mirrorDevice', f, () => W.mirrorDevice(f));
        }
      }
    }
  }

  for (const own of [0, 1, 2, 500, -1, 0.5, NaN]) add(`source: ${own}`, 'sourceWanted', { own }, () => W.sourceWanted(own));

  const kinds = ['photo', 'video', 'voice', 'file', '', 'Photo', undefined];
  for (const way of ['mirror', 'pressure'] as const) {
    for (const from of ['chat', 'diary', 'nest'] as const) {
      for (const kind of kinds) {
        for (const own of [true, false]) {
          for (const photo of [true, false]) {
            for (const local of [true, false]) {
              for (const preview of [true, false]) {
                const f = { kind, own, photo, local, preview };
                add(`pick: ${way} · ${from} · ${JSON.stringify(f)}`, 'reducePick', { way, from, ...f }, () => W.reducePick(way, from, f));
              }
            }
          }
        }
      }
    }
  }
  add('pick: chat without facts', 'reducePick', { way: 'mirror', from: 'chat' }, () => W.reducePick('mirror', 'chat', {}));
  add('pick: nest without facts', 'reducePick', { way: 'pressure', from: 'nest' }, () => W.reducePick('pressure', 'nest', {}));

  const nums: Array<[number, number]> = [
    [0, 0], [-5, 0], [100, 0], [100, 99], [100, 100], [100, 101], [1, 0.5], [2 ** 40, 2 ** 39], [NaN, 0], [100, NaN],
  ];
  for (const [toFree, freed] of nums) {
    for (const owner of [true, false]) {
      for (const confirmed of [undefined, null, true, false]) {
        const f = { toFree, freed, owner, confirmed };
        add(`cache: ${JSON.stringify(f)}`, 'cacheStep', { toFree: String(toFree), freed: String(freed), owner, confirmed: confirmed ?? null }, () => W.cacheStep(f));
      }
    }
  }

  for (const limitSet of [true, false]) add(`next: start · ${limitSet}`, 'pressureNext', { at: 'start', limitSet }, () => W.pressureNext('start', { limitSet }));
  const estimates: Array<[boolean, number | null, number | null]> = [
    [true, 1000, 900], [true, 1000, 800], [true, 1000, 799], [true, 1000, 801], [true, 1000, 1500], [false, 1000, 1500],
    [true, null, 900], [true, 1000, null], [true, null, null], [true, 0, 0], [true, 0, 5], [true, 1e12, 9e11], [true, 3, 7],
  ];
  for (const [near, limit, usage] of estimates) {
    const f = { near, limit, usage };
    add(`next: estimated · ${JSON.stringify(f)}`, 'pressureNext', { at: 'estimated', ...f }, () => W.pressureNext('estimated', f));
  }
  const frees: Array<[number, number]> = [[100, 0], [100, 50], [100, 100], [100, 150], [0.5, 0.25], [100, NaN], [NaN, 1]];
  for (const at of ['cache', 'parts', 'reduce'] as const) {
    for (const [toFree, freed] of frees) {
      for (const allowed of [true, false]) {
        const f = { toFree, freed, allowed };
        add(`next: ${at} · ${JSON.stringify(f)}`, 'pressureNext', { at, toFree: String(toFree), freed: String(freed), allowed }, () => W.pressureNext(at, f));
      }
    }
  }

  for (const cloudOff of [true, false]) {
    for (const allowed of [true, false]) add(`notice: ${cloudOff} · ${allowed}`, 'noticeGate', { cloudOff, allowed }, () => W.noticeGate(cloudOff, allowed));
  }

  return {
    note: 'Preview reduction and storage-pressure plan (5988b): every case is one function of media-pressure-rules.ts with its arguments (args, JSON text; odd numbers as text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('device: {"identity":true,"listed":false,"found":true,"mode":"mirror"}') !== 'false') bad.push('media-pressure-rules: a device whose list did not load reduces');
  if (ret('pick: pressure · chat · {"kind":"photo","own":false,"photo":true,"local":true,"preview":true}') !== 'false') bad.push('media-pressure-rules: a chat photo without its own cloud copy is reduced');
  if (ret('next: parts · {"toFree":100,"freed":50,"allowed":false}') !== '{"then":"notice","toFree":50}') bad.push('media-pressure-rules: originals are reduced without leave');
  return bad;
}
