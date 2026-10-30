/**
 * Day time-block vectors (N2, card 5 part 8, cover 4025; card 5 5.10, 5.10.2
 * pause, 5.10.3 substitute, 446f, 1064, 3485): the rules of the own time
 * blocks, written by the web app's own functions (`block-substitute.ts`,
 * `block-pause.ts`, `block-types.ts`, `block-dnd.ts`) —
 *
 *   * a block's weekdays (the legacy single day), the pause on a day, the
 *     substitute set into the original's window (never a chain, never itself,
 *     a deleted one is a hole), the blocks standing on a day, a removed
 *     block's references dropped;
 *   * an appointment holding a block's window on a day (not when made only
 *     for others), the pauses following their appointment (kept, handed on
 *     to another appointment holding the window, or gone; hand-made pauses
 *     untouched; an appointment not seen before costs nothing);
 *   * the block type catalogue (built-ins under their overrides, tombstones,
 *     own types, the legacy `interruptible`, the neutral default) and its
 *     priority and availability rules;
 *   * the stored blocks read in their order, a window that runs on, the block
 *     at a minute, the do-not-disturb of the running block and the whitelist
 *     (a contact, a list).
 *
 * Each case is the adapter's call — question or action `k`/`q`, the argument
 * text `a` (`day-core.ts` marks) — on the store `seed`, with the web answer
 * `ret` in the core's form: where the web handed back the very block it got,
 * the core answers its place (`onDate`: its index; `resolve`: `true`;
 * `strip`/`reconcile`: `null` per unchanged block), so the adapter can give
 * the caller the same object. `{"throws":"TypeError"}` for a TypeError.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_blocks.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Case { k: 'q' | 'a'; q: string; a: string; seed: Record<string, string>; ret: string; after: Record<string, string | null> }

const j = (v: unknown) => JSON.stringify(v);
export const KEYS = ['aregoland_calendar_block_types', 'aregoland_calendar_time_blocks', 'aregoland_contact_categories'] as const;

const blk = (id: string, o: Rec = {}): Rec => ({ id, name: `Block ${id}`, daysOfWeek: [0, 1, 2, 3, 4], startTime: '09:00', endTime: '12:00', isInterruptible: false, priority: 0, ...o });
const ex = (id: string, from: string, to: string, o: Rec = {}): Rec => ({ id, startDate: from, endDate: to, ...o });
const ev = (id: string, o: Rec = {}): Rec => ({ id, title: id, date: '2026-10-26', startTime: '10:00', duration: '1h', ...o });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-blocks-vectors');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const Sub = await import('../../../src/app/lib/block-substitute');
    const Pause = await import('../../../src/app/lib/block-pause');
    const Types = await import('../../../src/app/lib/block-types');
    const Dnd = await import('../../../src/app/lib/block-dnd');

    const cases: Case[] = [];
    let seed: Record<string, string> = {};
    const setSeed = (s: Rec = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      seed = {};
      for (const [k, v] of Object.entries(s)) seed[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    };
    const step = (k: 'q' | 'a', q: string, args: Rec, call: () => unknown) => {
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cases.push({ k, q, a: dayText(args), seed: { ...seed }, ret, after: Object.fromEntries(KEYS.map((key) => [key, localStorage.getItem(key)])) });
    };
    const q = (name: string, args: Rec, call: () => unknown) => step('q', name, args, call);
    /** Per element: `null` where the web gave back the block it got. */
    const places = (input: unknown[], out: unknown[]) => out.map((b, i) => (b === input[i] ? null : b));

    // ── substitutes ─────────────────────────────────────────────────────────
    setSeed();
    const a = blk('a', { exceptions: [ex('e1', '2026-10-26', '2026-10-28', { substituteBlockId: 'b' }), ex('e2', '2026-11-02', '2026-11-02'), ex('e3', '2026-11-09', '2026-11-09', { substituteBlockId: 'a' }), ex('e4', '2026-11-16', '2026-11-16', { substituteBlockId: 'gone' })] });
    const b = blk('b', { name: 'Ersatz', daysOfWeek: [5], startTime: '14:00', endTime: '15:00', color: 'pink', blockType: 'family', priority: 3, doNotDisturb: { enabled: true, allowedContacts: [], notificationMode: 'silent' }, exceptions: [ex('x', '2026-10-26', '2026-10-26')] });
    const c = blk('c', { daysOfWeek: undefined, dayOfWeek: 2, priority: 1 });
    const d = blk('d', { daysOfWeek: undefined });
    const e = blk('e', { daysOfWeek: [6], exceptions: [] });
    const all = [a, b, c, d, e];
    for (const x of [...all, blk('n', { daysOfWeek: null, dayOfWeek: 0 }), blk('m', { daysOfWeek: undefined, dayOfWeek: null }), {}]) q('days', { block: x }, () => Sub.blockDays(x as never));
    for (const x of all) {
      for (const date of ['2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-11-02', '2026-11-09', '2026-11-16', '', '2026-10-26T10:00']) {
        q('exceptionOn', { block: x, date }, () => Sub.exceptionOn(x as never, date));
        q('resolve', { block: x, date, all }, () => { const r = Sub.resolveBlockOnDate(x as never, date, all as never); return r === x ? true : r; });
      }
    }
    for (const exc of [...(a.exceptions as Rec[]), ex('z', '2026-01-01', '2026-01-01', { substituteBlockId: '' })]) q('substitute', { block: a, ex: exc, all }, () => Sub.substituteFor(a as never, exc as never, all as never));
    q('substitute', { block: blk('q', { daysOfWeek: undefined, dayOfWeek: 3 }), ex: ex('s', '1', '2', { substituteBlockId: 'b' }), all }, () => Sub.substituteFor(blk('q', { daysOfWeek: undefined, dayOfWeek: 3 }) as never, ex('s', '1', '2', { substituteBlockId: 'b' }) as never, all as never));
    for (const [date, wd] of [['2026-10-26', 0], ['2026-10-27', 1], ['2026-10-28', 2], ['2026-10-30', 4], ['2026-10-31', 5], ['2026-11-01', 6], ['2026-11-02', 0], ['2026-11-09', 0], ['2026-11-16', 0], ['2026-10-26', 7]] as const) {
      q('onDate', { all, date, weekday: wd }, () => Sub.blocksOnDate(all as never, date, wd).map((r) => { const i = all.indexOf(r as never); return i >= 0 ? i : r; }));
    }
    for (const removed of ['b', 'a', 'gone', 'none']) q('strip', { blocks: all, removed }, () => places(all, Sub.stripSubstituteRefs(all as never, removed)));
    q('strip', { blocks: [], removed: 'b' }, () => places([], Sub.stripSubstituteRefs([], 'b')));
    for (const bad of [null, 5, 'x']) q('exceptionOn', { block: blk('w', { exceptions: bad }), date: '2026-10-26' }, () => Sub.exceptionOn(blk('w', { exceptions: bad }) as never, '2026-10-26'));
    q('exceptionOn', { block: blk('w', { exceptions: [null] }), date: '2026-10-26' }, () => Sub.exceptionOn(blk('w', { exceptions: [null] }) as never, '2026-10-26'));

    // ── the pause follows its appointment ───────────────────────────────────
    const holds: [Rec, Rec, string][] = [
      [ev('h1'), blk('w'), '2026-10-26'], [ev('h2', { startTime: '12:00' }), blk('w'), '2026-10-26'], [ev('h3', { startTime: '08:00', duration: '1h' }), blk('w'), '2026-10-26'],
      [ev('h4', { startTime: '08:30' }), blk('w'), '2026-10-26'], [ev('h5', { organizerAttending: false }), blk('w'), '2026-10-26'], [ev('h6', { organizerAttending: true }), blk('w'), '2026-10-26'],
      [ev('h7'), blk('w'), '2026-10-27'], [ev('h8', { rrule: 'FREQ=DAILY' }), blk('w'), '2026-10-29'], [ev('h9', { startTime: '11:59', duration: 'custom', customDurationMinutes: 1 }), blk('w'), '2026-10-26'],
      [ev('h10', { endDate: '2026-10-28', startTime: '20:00', duration: undefined }), blk('w'), '2026-10-27'], [ev('h11'), blk('w', { startTime: '10:30', endTime: '10:30' }), '2026-10-26'],
      [ev('h12', { startTime: undefined }), blk('w'), '2026-10-26'],
    ];
    for (const [x, y, date] of holds) q('holds', { ev: x, block: y, date }, () => Pause.eventHoldsBlockDay(x as never, y as never, date));

    const pb = (exs: Rec[], o: Rec = {}) => blk('p', { exceptions: exs, ...o });
    const E1 = ev('ev1');
    const E1moved = ev('ev1', { date: '2026-10-27' });
    const E1later = ev('ev1', { startTime: '13:00' });
    const E2 = ev('ev2', { startTime: '11:00' });
    const E3 = ev('ev3', { date: '2026-10-27', startTime: '09:30' });
    const pauseEx = ex('pe', '2026-10-26', '2026-10-26', { eventId: 'ev1' });
    const handEx = ex('he', '2026-10-26', '2026-10-26');
    const recCases: [string, Rec[], Rec[], Rec[]][] = [
      ['unchanged', [pb([pauseEx])], [E1], [E1]],
      ['deleted', [pb([pauseEx])], [E1], []],
      ['deleted, hand-made stays', [pb([handEx, pauseEx])], [E1], []],
      ['moved away', [pb([pauseEx])], [E1], [E1moved]],
      ['moved out of the window', [pb([pauseEx])], [E1], [E1later]],
      ['changed, still holds', [pb([pauseEx])], [E1], [ev('ev1', { title: 'neu' })]],
      ['heir', [pb([pauseEx])], [E1, E2], [E2]],
      ['heir on another pause day', [pb([ex('pe', '2026-10-26', '2026-10-27', { eventId: 'ev1' })])], [E1], [E3]],
      ['not seen before', [pb([pauseEx])], [], []],
      ['no exceptions', [blk('p'), blk('q', { exceptions: [] })], [E1], []],
      ['pause on a non-block day', [pb([ex('pe', '2026-10-31', '2026-11-01', { eventId: 'ev1' })])], [E1], [E1moved]],
      ['broken range', [pb([ex('pe', '2026-10-26', '2027-12-31', { eventId: 'ev1' })])], [E1], []],
      ['two blocks', [pb([pauseEx]), blk('r', { exceptions: [pauseEx, ex('pf', '2026-10-27', '2026-10-27', { eventId: 'ev3' })] })], [E1, E3], [E3]],
      ['only for others', [pb([pauseEx])], [E1, E2], [ev('ev2', { startTime: '11:00', organizerAttending: false })]],
      ['last pause gone', [pb([pauseEx], { color: 'blue' })], [E1], []],
    ];
    for (const [, blocks, prev, next] of recCases) {
      // `same`: the appointments the caller handed over unchanged (same object).
      const nextById = new Map(next.map((x) => [x.id, x] as const));
      const prevById = new Map(prev.map((x) => [x.id, x] as const));
      const sameIds = [...prevById.keys()].filter((id) => prevById.get(id) === nextById.get(id));
      q('reconcile', { blocks, prev, next, same: sameIds }, () => { const r = Pause.reconcileEventPauses(blocks as never, prev as never, next as never); return r === null ? null : places(blocks, r); });
    }

    // ── block types ─────────────────────────────────────────────────────────
    const catalogs: unknown[] = [
      [], [{ id: 'work', name: 'Büro', color: 'teal' }], [{ id: 'sleep', deleted: true, icon: 'moon' }], [{ id: 'own1', name: 'Chor', icon: 'music', color: '#ff0000', availability: 'busy', locksPriority: true }],
      [{ id: 'own2', name: 'Weg', icon: 'car', deleted: true }], [{ id: 'interruptible', name: 'x', icon: 'clock' }], [{ id: 'own1', name: 'A', icon: 'x', builtin: true }, { id: 'focus', builtin: false, i18nKey: 'k', icon: 'sun' }],
      [{ id: 'work', deleted: false, locksPriority: true }, { id: 'own3', icon: 'star' }],
    ];
    setSeed();
    for (const cat of catalogs) {
      q('types', { stored: cat }, () => Types.resolveBlockTypes(cat as never));
      for (const id of ['work', 'sleep', 'own1', 'own2', 'interruptible', 'focus', 'nope', undefined, '']) {
        q('type', { id, stored: cat }, () => Types.getBlockTypeDef(id, cat as never));
        q('locks', { id, stored: cat }, () => Types.blockTypeLocksPriority(id, cat as never));
        for (const cx of ['work', 'private', undefined]) q('availability', { id, context: cx, stored: cat }, () => Types.blockTypeAvailability(id, cx as never, cat as never));
      }
    }
    for (const raw of [undefined, '[]', j(catalogs[3]), '{x', '{"a":1}', 'null', '5']) {
      setSeed(raw === undefined ? {} : { aregoland_calendar_block_types: raw });
      q('catalog', {}, () => Types.loadBlockTypeCatalog());
      q('types', {}, () => Types.resolveBlockTypes());
      q('type', { id: 'own1' }, () => Types.getBlockTypeDef('own1'));
      q('locks', { id: 'own1' }, () => Types.blockTypeLocksPriority('own1'));
      q('availability', { id: 'own1' }, () => Types.blockTypeAvailability('own1'));
    }
    setSeed();
    for (const entries of [[{ id: 'own1', name: 'A', icon: 'x', updatedAt: undefined }], []]) step('a', 'saveCatalog', { entries }, () => Types.saveBlockTypeCatalog(entries as never));

    // ── stored blocks, windows, do-not-disturb ──────────────────────────────
    for (const raw of [undefined, j([blk('x', { priority: 2 }), blk('y', { priority: 1 }), blk('z', { priority: undefined }), blk('w', { priority: 1 })]), '{x', '{"a":1}', 'null']) {
      setSeed(raw === undefined ? {} : { aregoland_calendar_time_blocks: raw });
      q('raw', {}, () => Dnd.loadTimeBlocksRaw());
    }
    setSeed();
    for (const [s, en] of [['09:00', '12:00'], ['12:00', '09:00'], ['09:00', '09:00'], ['', '01:00'], ['x', 'y'], ['9', '10'], ['09:00', '24:00'], ['23:59', '00:00'], ['8:x', '8:30'], ['-1:00', '00:00']]) {
      q('windowValid', { startTime: s, endTime: en }, () => Dnd.isBlockWindowValid(s, en));
    }
    const ranked = [blk('r1', { startTime: '09:00', endTime: '10:00' }), blk('r2', { startTime: '09:30', endTime: '11:00' }), blk('r3', { startTime: '11:00', endTime: '10:00' })];
    for (const m of [0, 539, 540, 570, 599, 600, 659, 660, 1440, -1, NaN]) q('atMinute', { blocks: ranked, minute: m }, () => { const r = Dnd.blockAtMinute(ranked as never, m); return r === undefined ? undefined : ranked.indexOf(r as never); });

    const dndBlocks = [
      blk('d1', { priority: 2, startTime: '08:00', endTime: '18:00', doNotDisturb: { enabled: true, allowedContacts: ['c1', 'list:fam'], notificationMode: 'vibration' } }),
      blk('d2', { priority: 1, startTime: '12:00', endTime: '13:00', doNotDisturb: { enabled: false, allowedContacts: [], notificationMode: 'silent' } }),
      blk('d3', { priority: 3, daysOfWeek: [5, 6], doNotDisturb: { enabled: true, notificationMode: 'silent' }, exceptions: [ex('x', '2026-10-31', '2026-10-31', { substituteBlockId: 'd4' })] }),
      blk('d4', { priority: 4, daysOfWeek: [], name: 'Ersatz', doNotDisturb: { enabled: true, allowedContacts: ['c9'], notificationMode: 'normal' } }),
      blk('d5', { priority: 0, startTime: '20:00', endTime: '19:00', doNotDisturb: { enabled: true, allowedContacts: [], notificationMode: 'silent' } }),
    ];
    setSeed({ aregoland_calendar_time_blocks: dndBlocks, aregoland_contact_categories: { c2: ['fam'], c3: ['work'], c4: 'fam', c5: ['fam', 'x'] } });
    for (const [date, wd, h, mi] of [[26, 0, 7, 59], [26, 0, 8, 0], [26, 0, 12, 30], [26, 0, 13, 0], [26, 0, 17, 59], [26, 0, 18, 0], [31, 5, 10, 0], [1, 6, 10, 0], [26, 0, 20, 30]] as const) {
      const now = new Date(2026, date === 1 ? 10 : 9, date, h, mi);
      const ds = `2026-${date === 1 ? '11' : '10'}-${String(date).padStart(2, '0')}`;
      q('active', { date: ds, weekday: wd, minutes: h * 60 + mi }, () => Dnd.getActiveBlockDND(now));
    }
    for (const dev of ['c1', 'c2', 'c3', 'c4', 'c5', 'c9', '', null, undefined, 'list:fam']) {
      for (const wl of [['c1', 'list:fam'], [], ['list:'], ['list:work', 'c2'], ['c9']]) q('whitelisted', { deviceId: dev, whitelist: wl }, () => Dnd.isInBlockWhitelist(dev, wl));
    }
    for (const raw of ['{x', '[]', 'null', '{"c2":"fam"}']) {
      setSeed({ aregoland_contact_categories: raw });
      q('whitelisted', { deviceId: 'c2', whitelist: ['list:fam'] }, () => Dnd.isInBlockWhitelist('c2', ['list:fam']));
    }
    for (const raw of [j([]), j([blk('o', { doNotDisturb: { enabled: true, notificationMode: 'silent' } })]), j([blk('o', { daysOfWeek: [0], doNotDisturb: { enabled: true, allowedContacts: undefined, notificationMode: 'silent' } })])]) {
      setSeed({ aregoland_calendar_time_blocks: raw });
      q('active', { date: '2026-10-26', weekday: 0, minutes: 600 }, () => Dnd.getActiveBlockDND(new Date(2026, 9, 26, 10, 0)));
    }

    return {
      note: 'Card 5 time blocks (4025, 5.10): each case is the adapter call (question or action k/q, argument text a with day-core.ts marks) on the stored seed, with the web answer ret in the core form (the place of a block the web handed back unchanged: onDate its index, resolve true, strip/reconcile null per unchanged block; {"throws":"TypeError"}) and the stored texts after.',
      sources: ['src/app/lib/block-substitute.ts', 'src/app/lib/block-pause.ts', 'src/app/lib/block-types.ts', 'src/app/lib/block-dnd.ts', 'src/app/lib/day-core.ts'],
      cases,
    };
  } finally {
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.cases.length < 600) problems.push('day-blocks: fewer cases than written');
  for (const name of ['days', 'exceptionOn', 'substitute', 'resolve', 'onDate', 'strip', 'holds', 'reconcile', 'types', 'type', 'locks', 'availability', 'catalog', 'saveCatalog', 'raw', 'windowValid', 'atMinute', 'active', 'whitelisted']) {
    if (!doc.cases.some((c) => c.q === name)) problems.push(`day-blocks: no ${name} case`);
  }
  if (!doc.cases.some((c) => c.q === 'reconcile' && c.ret === '{"v":null}')) problems.push('day-blocks: reconcile never keeps all');
  if (!doc.cases.some((c) => c.ret === '{"throws":"TypeError"}')) problems.push('day-blocks: no TypeError case');
  return problems;
}
