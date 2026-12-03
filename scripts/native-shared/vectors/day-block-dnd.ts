/**
 * Day block do-not-disturb vectors (N2 follow-up 4460aw; card 5 5.10,
 * 5.10.3, 446f): what `block-dnd.ts` and `block-types.ts` still decided on
 * the web after the blocks moved (4025), written by the web app's own
 * functions — the running block's do-not-disturb at a local clock (the
 * local day, the weekday from Monday, the minute of the day), the block's
 * mode for a sender (whitelisted directly or through a list), the one
 * precedence of the three quiet sources (a chat muted, the quiet hours, the
 * block) and a block type's shown name.
 *
 * Each scenario starts on its `seed`; each step is the question `q` of part
 * `blocks`, its argument text `a` (the clock's parts as `Date` gives them,
 * the chat mute and the quiet hours as the other cards answer them), the
 * answer text `r` the core gives (`{"throws": "TypeError"}` where the web
 * threw; for a type's name `{text}` or `{key}`, the web's `t` stood in by
 * a mark) and the store after. The zone is Europe/Berlin while writing.
 * Since 4460aw both files ask the core (`core/src/cards/day/block_dnd.rs`,
 * `core/tests/vectors_day_block_dnd.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { q: string; a: string; r: string; after: Record<string, string | null> }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);
const KEYS = ['aregoland_calendar_time_blocks', 'aregoland_contact_categories'];
const blk = (id: string, o: Rec = {}): Rec => ({ id, name: `Block ${id}`, daysOfWeek: [0, 1, 2, 3, 4], startTime: '09:00', endTime: '12:00', isInterruptible: false, priority: 0, ...o });
const ex = (id: string, from: string, to: string, o: Rec = {}): Rec => ({ id, startDate: from, endDate: to, ...o });

const BLOCKS = [
  blk('d1', { priority: 2, startTime: '08:00', endTime: '18:00', doNotDisturb: { enabled: true, allowedContacts: ['c1', 'list:fam'], notificationMode: 'vibration' } }),
  blk('d2', { priority: 1, startTime: '12:00', endTime: '13:00', doNotDisturb: { enabled: false, allowedContacts: [], notificationMode: 'silent' } }),
  blk('d3', { priority: 3, daysOfWeek: [5, 6], doNotDisturb: { enabled: true, notificationMode: 'silent' }, exceptions: [ex('x', '2026-10-31', '2026-10-31', { substituteBlockId: 'd4' })] }),
  blk('d4', { priority: 4, daysOfWeek: [], name: 'Ersatz', doNotDisturb: { enabled: true, allowedContacts: ['c9'], notificationMode: 'normal' } }),
  blk('d5', { priority: 0, startTime: '20:00', endTime: '19:00', doNotDisturb: { enabled: true, allowedContacts: [], notificationMode: 'silent' } }),
  blk('d6', { priority: 5, daysOfWeek: [6], startTime: '00:00', endTime: '01:00', doNotDisturb: { enabled: true, allowedContacts: [], notificationMode: 'silent' } }),
];
const CATEGORIES = { c2: ['fam'], c3: ['work'], c4: 'fam' };

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-block-dnd-vectors');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const Dnd = await import('../../../src/app/lib/block-dnd');
    const Types = await import('../../../src/app/lib/block-types');
    const Mute = await import('../../../src/app/lib/chat-mute');
    const Quiet = await import('../../../src/app/lib/quiet-hours');

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Rec) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) s[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const q = (name: string, args: Rec, call: () => unknown) => {
      let r: string;
      try { r = dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; r = j({ throws: 'TypeError' }); }
      cur.steps.push({ q: name, a: dayText(args), r, after: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])) });
    };
    const parts = (d: Date) => ({ year: d.getFullYear(), month: d.getMonth(), date: d.getDate(), day: d.getDay(), hours: d.getHours(), minutes: d.getMinutes() });

    // Local clocks: Monday 26.10.2026 through the day, Saturday 31.10 (the
    // substitute), Sunday 1.11 (the weekday wraps), a year turn, the clock
    // change night (Sunday 25.10, 02:30 twice).
    const CLOCKS: Date[] = [
      new Date(2026, 9, 26, 7, 59), new Date(2026, 9, 26, 8, 0), new Date(2026, 9, 26, 12, 30), new Date(2026, 9, 26, 13, 0),
      new Date(2026, 9, 26, 17, 59), new Date(2026, 9, 26, 18, 0), new Date(2026, 9, 26, 20, 30), new Date(2026, 9, 31, 10, 0),
      new Date(2026, 10, 1, 10, 0), new Date(2026, 10, 1, 0, 30), new Date(2026, 11, 31, 23, 59), new Date(2027, 0, 4, 9, 0),
      new Date(Date.UTC(2026, 9, 25, 0, 30)), new Date(Date.UTC(2026, 9, 25, 1, 30)),
    ];

    scenario('the running block at a clock', { aregoland_calendar_time_blocks: BLOCKS, aregoland_contact_categories: CATEGORIES });
    for (const now of CLOCKS) q('activeAt', { clock: parts(now) }, () => Dnd.getActiveBlockDND(now));

    scenario('a sender in a block', { aregoland_calendar_time_blocks: BLOCKS, aregoland_contact_categories: CATEGORIES });
    for (const now of [CLOCKS[2], CLOCKS[3], CLOCKS[7], CLOCKS[0]]) {
      for (const dev of ['c1', 'c2', 'c3', 'c4', 'c9', '', null, undefined]) q('senderBlock', { clock: parts(now), deviceId: dev }, () => Dnd.getActiveBlockDndForSender(dev, now));
    }

    scenario('no blocks', {});
    q('activeAt', { clock: parts(CLOCKS[1]) }, () => Dnd.getActiveBlockDND(CLOCKS[1]));
    q('senderBlock', { clock: parts(CLOCKS[1]), deviceId: 'c3' }, () => Dnd.getActiveBlockDndForSender('c3', CLOCKS[1]));

    // ── the three quiet sources ─────────────────────────────────────────────
    const QUIET_EVENING = { enabled: true, windows: [{ start: '20:00', end: '07:00', days: [0, 1, 2, 3, 4, 5, 6] }] };
    for (const [name, mute, quietHours] of [
      ['nothing muted, no quiet hours', null, null],
      ['c3 muted', 'c3', null],
      ['quiet hours in the evening', null, QUIET_EVENING],
      ['c1 muted and quiet hours', 'c1', QUIET_EVENING],
    ] as const) {
      scenario(`quiet sources: ${name}`, { aregoland_calendar_time_blocks: BLOCKS, aregoland_contact_categories: CATEGORIES });
      if (mute) Mute.setChatMuted(mute, true);
      if (quietHours) Quiet.saveQuietHours(quietHours as never);
      for (const now of [CLOCKS[2], CLOCKS[6], CLOCKS[8]]) {
        for (const dev of ['c1', 'c3', null]) {
          const muted = Mute.isChatMuted(dev);
          const quietNow = Quiet.isQuietHoursActive(now);
          q('effective', { muted, quiet: quietNow, clock: parts(now), deviceId: dev }, () => Dnd.getEffectiveDndForSender(dev, now));
        }
      }
    }

    // ── a block type's shown name ──────────────────────────────────────────
    scenario('a block type\'s name', {});
    // The web's `t` stands in by a mark: what came back marked was translated,
    // so the core answers it as `{key}` (the def's key as it stood).
    const MARK = '\u0000t:';
    const t = (key: string) => `${MARK}${key}`;
    const DEFS: unknown[] = [
      { id: 'work', i18nKey: 'calendar.blockTypeWork' }, { id: 'own', name: '  Lernen ' }, { id: 'blank', name: '   ', i18nKey: 'calendar.blockTypeFree' },
      { id: 'bare', name: '' }, { id: 'nbsp', name: '\u00a0\u2003' }, { name: 'Ohne Id' }, {}, { id: 'num', name: 7 }, { id: 'key-num', i18nKey: 3 },
      { id: 'both', name: 'Eigen', i18nKey: 'calendar.blockTypeWork' }, null,
    ];
    for (const d of DEFS) {
      q('typeLabel', { def: d }, () => {
        const shown = Types.blockTypeLabel(d as never, t);
        return typeof shown === 'string' && shown.startsWith(MARK) ? { key: (d as { i18nKey: unknown }).i18nKey } : { text: shown };
      });
    }

    return {
      note: 'Card 5 block do-not-disturb (4460aw): each scenario starts on its seed; each step is question q of part blocks, the argument text a and the answer text r the core must give (src/app/lib/day-core.ts marks undefined and non-finite numbers) and the store after.',
      sources: ['src/app/lib/block-dnd.ts', 'src/app/lib/block-types.ts', 'src/app/lib/day-core.ts'],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 80) problems.push('day-block-dnd: fewer steps than written');
  if (!steps.some((s) => s.q === 'senderBlock' && s.r === '{"v":null}' && s.a.includes('"deviceId":"c2"'))) problems.push('day-block-dnd: a list on the whitelist no longer lets its contact through');
  if (!steps.some((s) => s.q === 'effective' && s.r === '{"v":"silent"}' && s.a.includes('"muted":true'))) problems.push('day-block-dnd: a muted chat is no longer silent');
  if (!steps.some((s) => s.q === 'typeLabel' && s.r.includes('"key"'))) problems.push('day-block-dnd: a type\'s i18n key is no longer asked');
  return problems;
}
