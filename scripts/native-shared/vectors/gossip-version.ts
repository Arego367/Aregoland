/**
 * A house's version order (4929b, card App part `gossip`): written by the
 * web's own `gossip.ts` —
 *
 *   * the conflict rule: the higher version wins, at the same version the
 *     higher role (founder > admin > member and custom roles > guest; a name
 *     of `Object.prototype` compares as NaN), at the same role the later
 *     change time — with JavaScript's comparisons on texts, numbers and
 *     anything else a stored entry may hold;
 *   * an incoming meta: only an object with a non-negative safe integer
 *     version; texts cut to 200/100/40 units (half a surrogate pair kept),
 *     missing ones filled;
 *   * what an accepted sync stores: the counter bounded by the sender's jump
 *     (64 privileged, 1 otherwise) and never backwards (a text version adds
 *     as text), by and role the sender's (`"guest"` for none), the change
 *     time capped at now — now given, from the clock, beyond 9999 and out
 *     of range (RangeError);
 *   * the store of versions: get, increment, set and accept over a stored
 *     object — missing, broken, an array, implausible entries dropped and
 *     written back, numeric house ids ordered first, names of
 *     `Object.prototype`, an unset meta, a refused write kept on the shelf.
 *
 * Each step records the answer (or what was thrown) as text and the stored
 * text both as the store holds it and as the shelf door reads it. Since
 * 4929b the rules are the core's; the committed file is the web's behaviour
 * from before (`core/tests/vectors_gossip_version.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const KEY = 'aregoland_space_versions';

type Step = { op: string; now: number; [k: string]: unknown };

export async function build() {
  const env = installEnv('gossip-version-vectors-4929');
  const g = globalThis as unknown as { Date: DateConstructor };
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  const realSet = Storage.prototype.setItem;
  const refused = new Set<string>();
  Storage.prototype.setItem = function (k: string, v: string) {
    if (refused.has(k)) throw new DOMException('full', 'QuotaExceededError');
    return realSet.call(this, k, v);
  };
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    console.warn = () => {};
    const gossip = await import('../../../src/app/lib/gossip');
    const { readLocal } = await import('../../../src/app/lib/local-store');
    const m = (version: unknown, role: unknown = 'member', at: unknown = '2026-10-21T10:00:00.000Z', by: unknown = 'dev-a') =>
      ({ version, lastChangedBy: by, lastChangedRole: role, lastChangedAt: at });
    const half = 'x'.repeat(199) + '\u{1F600}';
    const resolves: Array<[unknown, unknown]> = [
      [m(1), m(2)], [m(2), m(1)], [m(3, 'member'), m(3, 'admin')], [m(3, 'founder'), m(3, 'admin')],
      [m(3, 'guest'), m(3, 'Lehrer')], [m(3, 'Lehrer'), m(3, 'member', '2026-10-21T10:00:00.001Z')],
      [m(3, 'Lehrer'), m(3, 'member', '2026-10-21T10:00:00.000Z')], [m(3), m(3, 'toString')], [m(3, 'constructor'), m(3, 'guest')],
      [m(3, 'member', '2026-10-21T10:00:00.000Z'), m(3, 'member', '2026-10-21T09:59:59.999Z')],
      [m(3, 'member', 5), m(3, 'member', 7)], [m(3, 'member', '10'), m(3, 'member', 9)], [m(3, 'member', '10'), m(3, 'member', '9')],
      [m('10'), m(9)], [m('10'), m('9')], [m(null), m(0, 'admin')], [{}, m(0)], [{}, {}], [m(1), {}],
      [m(3, undefined), m(3, 'member', 'b')], [m(3, ['admin']), m(3, 'member')], [m(3, 'member', '￿'), m(3, 'member', '\u{1F600}')],
      [m(3, 'member', ''), m(3, 'member', null)], [m(true), m(1, 'founder', 'z')], [m(-1e308), m(1e308)],
    ];
    const sanitizes: unknown[] = [
      null, 0, 5, 'x', [], [1], {}, { version: '9' }, { version: -1 }, { version: 1.5 }, { version: 1e300 }, { version: -0 },
      { version: 2 ** 53 - 1 }, { version: 2 ** 53 }, { version: 0, extra: 1 }, { version: 4, lastChangedBy: half, lastChangedRole: 'r'.repeat(150), lastChangedAt: 'z'.repeat(50) },
      { version: 4, lastChangedBy: 7, lastChangedRole: null, lastChangedAt: ['x'] }, { version: 1e15, lastChangedBy: 'X', lastChangedRole: 'founder', lastChangedAt: '9999-01-01T00:00:00.000Z' },
    ];
    const S = (deviceId: unknown, role: unknown, privileged: unknown) => ({ deviceId, role, privileged });
    const boundeds: Array<[unknown, unknown, unknown, number | undefined]> = [
      [m(5), m(1e15, 'founder', '9999-01-01T00:00:00.000Z'), S('G', 'guest', false), T0],
      [m(5), m(1e15), S('A', 'admin', true), undefined],
      [m(5), m(3), S('A', 'admin', true), T0], [m(5), m(6, 'x', '2026-10-21T12:00:00.000Z'), S('M', 'member', false), T0],
      [m(5), m(70, 'x', '2026-10-21T12:00:00.001Z'), S('F', 'founder', 1), T0], [m(5), m(7, 'x', ''), S('M', '', 'yes'), T0],
      [m(5), m(7, 'x', 12), S(undefined, undefined, 0), T0], [m('5'), m(100), S('M', 'member', false), T0], [m('5'), m(100), S('M', 'member', true), T0],
      [{}, m(4), S('M', 'member', true), T0], [m(0), m(0, 'x', 'a'), S('M', 'admin', false), T0], [m(-0), m(-0), S('M', 'admin', false), T0],
      [m(5), m(9), S('M', 'member', false), 1e15], [m(5), m(9), S('M', 'member', false), -8.64e15], [m(5), m(9), S('M', 'member', false), 8.64e15],
      [m(5), m(9), S('M', 'member', false), 12.9], [m(5), m(9), S('M', 'member', false), NaN], [m(5), m(9), S('M', 'member', false), 8.64e15 + 1],
      [m(5), m(9), S('M', 'member', false), -1],
    ];
    const STEPS: Step[] = [
      ...resolves.map(([l, i], n) => ({ op: 'resolve', now: T0 + n, l, i })),
      ...sanitizes.map((raw, n) => ({ op: 'sanitize', now: T0 + 100 + n, raw })),
      { op: 'sanitize', now: T0 + 199 },
      ...boundeds.map(([l, i, s, at], n) => ({ op: 'bounded', now: T0 + 200 + n, l, i, s, at, atText: String(at) })),
      // The store.
      { op: 'get', now: T0 + 300, s: 'h1' },
      { op: 'accept', now: T0 + 301, s: 'h1', i: m(0, 'guest', '') },
      { op: 'accept', now: T0 + 302, s: 'h1', i: m(0, 'member', 'a') },
      { op: 'inc', now: T0 + 303, s: 'h1', by: 'dev-a', role: 'admin' },
      { op: 'inc', now: T0 + 304, s: 'h1', by: 'dev-b', role: 'member' },
      { op: 'inc', now: T0 + 305, s: 'h2', by: 'dev-a', role: 'founder' },
      { op: 'get', now: T0 + 306, s: 'h1' },
      { op: 'accept', now: T0 + 307, s: 'h1', i: m(2, 'admin', '2026-10-21T12:00:00.304Z') },
      { op: 'accept', now: T0 + 308, s: 'h1', i: m(2, 'member', '2026-10-21T12:00:00.305Z') },
      { op: 'set', now: T0 + 309, s: '10', m: m(4) },
      { op: 'set', now: T0 + 310, s: '2', m: m(3) },
      { op: 'set', now: T0 + 311, s: 'h3', m: { version: 7, lastChangedBy: half.slice(0, 200), extra: [1, { a: 2 }] } },
      { op: 'get', now: T0 + 312, s: 'h3' },
      { op: 'set', now: T0 + 313, s: 'h3' },
      { op: 'set', now: T0 + 314, s: 'h4', m: null },
      { op: 'get', now: T0 + 315, s: 'h1' },
      { op: 'set', now: T0 + 316, s: 'h5', m: m(1_000_001) },
      { op: 'get', now: T0 + 317, s: 'h5' },
      { op: 'raw', now: T0 + 318, text: JSON.stringify({ a: m(2), b: m(1e9), c: m('3'), d: m(1.5), e: null, f: m(-1), g: 5, h: m(1_000_000), i: { version: 0 } }) },
      { op: 'get', now: T0 + 319, s: 'h' },
      { op: 'inc', now: T0 + 320, s: 'i', by: 'dev-c', role: 'guest' },
      { op: 'get', now: T0 + 321, s: 'constructor' },
      { op: 'inc', now: T0 + 322, s: 'toString', by: 'dev-c', role: 'guest' },
      { op: 'get', now: T0 + 323, s: 'toString' },
      { op: 'get', now: T0 + 324, s: '__proto__' },
      { op: 'inc', now: T0 + 325, s: '__proto__', by: 'dev-c', role: 'guest' },
      { op: 'set', now: T0 + 326, s: '__proto__', m: m(3) },
      { op: 'accept', now: T0 + 327, s: 'hasOwnProperty', i: m(0, 'guest') },
      { op: 'raw', now: T0 + 328, text: '{"__proto__":{"version":2,"lastChangedBy":"p","lastChangedRole":"admin","lastChangedAt":"x"},"7":{"version":1},"z":{"version":1}}' },
      { op: 'get', now: T0 + 329, s: '__proto__' },
      { op: 'inc', now: T0 + 330, s: '__proto__', by: 'dev-d', role: 'member' },
      { op: 'set', now: T0 + 331, s: '3', m: m(1) },
      { op: 'raw', now: T0 + 332, text: '[{"version":1}]' },
      { op: 'get', now: T0 + 333, s: '0' },
      { op: 'inc', now: T0 + 334, s: 'h1', by: 'dev-a', role: 'admin' },
      { op: 'raw', now: T0 + 335, text: 'null' },
      { op: 'accept', now: T0 + 336, s: 'h1', i: m(0, 'founder', 'a') },
      { op: 'raw', now: T0 + 337, text: '{kaputt' },
      { op: 'get', now: T0 + 338, s: 'h1' },
      { op: 'inc', now: T0 + 339, s: 'h1', by: 'dev-a', role: 'admin' },
      { op: 'raw', now: T0 + 340, text: '' },
      { op: 'get', now: T0 + 341, s: 'h1' },
      { op: 'raw', now: T0 + 342, text: '{"h1":{"version":3,"lastChangedRole":5,"lastChangedAt":17},"h2":{"version":3,"lastChangedRole":"admin","lastChangedAt":"\\ud800"}}' },
      { op: 'accept', now: T0 + 343, s: 'h1', i: m(3, 'member', '20') },
      { op: 'accept', now: T0 + 344, s: 'h1', i: m(3, 'member', '16') },
      { op: 'accept', now: T0 + 345, s: 'h2', i: m(3, 'admin', '￿') },
      { op: 'inc', now: T0 + 346, s: 'h2', by: half.slice(0, 200), role: 'admin' },
      { op: 'refuse', now: T0 + 347, keys: [KEY] },
      { op: 'inc', now: T0 + 348, s: 'h1', by: 'dev-a', role: 'admin' },
      { op: 'get', now: T0 + 349, s: 'h1' },
      { op: 'inc', now: T0 + 350, s: 'h1', by: 'dev-a', role: 'admin' },
      { op: 'refuse', now: T0 + 351, keys: [] },
      { op: 'set', now: T0 + 352, s: 'h6', m: m(1) },
      { op: 'get', now: T0 + 353, s: 'h1' },
      { op: 'drop', now: T0 + 354 },
      { op: 'accept', now: T0 + 355, s: 'h7', i: m(0, 'admin', '') },
      { op: 'inc', now: T0 + 356, s: 'h7', by: 'dev-a', role: 'admin' },
    ];
    const text = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      const a = s as unknown as Record<string, unknown> & { s: string; keys: string[]; text: string };
      let out: string | null = null;
      let threw: string | null = null;
      try {
        switch (s.op) {
          case 'resolve': out = text(gossip.resolveConflict(a.l as never, a.i as never)); break;
          case 'sanitize': out = text(gossip.sanitizeIncomingVersionMeta(a.raw)); break;
          case 'bounded': {
            const at = 'atText' in a ? Number(a.atText) : undefined;
            out = text(a.at === undefined && a.atText === 'undefined'
              ? gossip.boundedVersionMeta(a.l as never, a.i as never, a.s as never)
              : gossip.boundedVersionMeta(a.l as never, a.i as never, a.s as never, at));
            break;
          }
          case 'get': out = text(gossip.SpaceVersionStore.get(a.s)); break;
          case 'inc': out = text(gossip.SpaceVersionStore.increment(a.s, a.by as string, a.role as string)); break;
          case 'set': out = text(gossip.SpaceVersionStore.set(a.s, a.m as never)); break;
          case 'accept': out = text(gossip.SpaceVersionStore.shouldAccept(a.s, a.i as never)); break;
          case 'raw': localStorage.setItem(KEY, a.text); break;
          case 'drop': localStorage.removeItem(KEY); break;
          case 'refuse': refused.clear(); for (const k of a.keys) refused.add(k); break;
          default: throw new Error(`gossip-version: unknown op ${s.op}`);
        }
      } catch (e) {
        threw = `${(e as Error).name}: ${(e as Error).message}`;
      }
      steps.push({ args: JSON.stringify(s), out, threw, stored: localStorage.getItem(KEY), read: readLocal(KEY) });
    }
    return { about: 'a house\'s version order (4929b, card App part `gossip`)', steps };
  } finally {
    Storage.prototype.setItem = realSet;
    g.Date = RealDate;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const outs = (op: string) => doc.steps.filter((s) => s.args.includes(`"op":"${op}"`)).map((s) => s.out);
  if (!outs('resolve').includes('"accept"') || !outs('resolve').includes('"reject"')) bad.push('gossip-version: the conflict rule never both accepted and rejected');
  if (!outs('sanitize').some((o) => o?.includes('\\ud83d'))) bad.push('gossip-version: no cut ended in half a surrogate pair');
  if (!doc.steps.some((s) => s.threw?.startsWith('RangeError'))) bad.push('gossip-version: no time out of range');
  if (!doc.steps.some((s) => s.stored !== s.read)) bad.push('gossip-version: the shelf never held a refused write');
  return bad;
}
