/**
 * Day invitation queue vectors (4460ct; card 5 5.32, 1817, 1831t): the move
 * of the old device-local calendar queue (`aregoland_calendar_pending_<room>`)
 * into the pot, written by the web app's own `migrateLegacyCalendarQueue` —
 * which entries move (an object with a kind), the runs the move notes on top
 * of the counter the park carries (`n < (attempts ?? 0)`), and the deadline
 * it pulls the entry down to (any number).
 *
 * Each step is the question `legacy` of part `invitations` with the old
 * text as the adapter hands it in, and its answer: the entries in order,
 * each `{item, notes, until}`. The answer is derived from what the web's move
 * visibly did: how many moved, and for one entry its counter and deadline in
 * the pot against the same entry parked alone (a deadline only where it lies
 * below the one the park stamps — a later one is pulled down to nothing).
 * A text that is no list made the web throw at every start; the core moves
 * nothing there (the attack test, `core/tests/attack_day_invitation_queue.rs`).
 *
 * Since 4460ct the move asks the core (`core/src/cards/day/invitations.rs`,
 * `core/tests/vectors_day_invitation_queue.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { q: string; a: string; r: string }
interface Scenario { name: string; steps: Step[] }

const ME = 'me0me0me0me0me0me0me0me0';
const PEER = 'f00df00df00df00df00df00d';
const ROOM = [ME, PEER].sort().join(':');
const KEY = `aregoland_calendar_pending_${ROOM}`;

const j = (v: unknown) => JSON.stringify(v);
const RSVP = (eventId: string, more: Rec = {}): Rec => ({
  kind: 'rsvp', eventId, rsvp: { _t: 'calendar_rsvp', eventId, responderDeviceId: ME, responderName: 'Ich', status: 'accepted' }, ...more,
});
const HOUR = 3_600_000;

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = process.env.TZ || 'Europe/Berlin';
  const env = installEnv('day-invitation-queue-vectors');
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  (globalThis as Rec).Date = FixedDate;
  const g = globalThis as Rec;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const LS = await import('../../../src/app/lib/local-store');
    const CI = await import('../../../src/app/lib/calendar-invitations');

    const fresh = () => {
      localStorage.clear();
      LS.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
    };
    /** The old text moved: how many, and what the pot holds after. */
    const moveOf = (text: string) => {
      fresh();
      localStorage.setItem(KEY, text);
      const moved = CI.migrateLegacyCalendarQueue();
      if (localStorage.getItem(KEY) !== null) throw new Error(`the old key stayed: ${text}`);
      return { moved, pot: CI.loadCalendarPending(ROOM) as unknown as Rec[] };
    };
    /** The same entry parked alone, without the move. */
    const parkedAlone = (item: Rec) => {
      fresh();
      CI.addCalendarPending(ROOM, item as never);
      return CI.loadCalendarPending(ROOM) as unknown as Rec[];
    };

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string) => { cur = { name, steps: [] }; scenarios.push(cur); };
    const said = (text: string, r: unknown) => cur.steps.push({ q: 'legacy', a: dayText({ text }), r: dayText({ v: r }) });

    // ── texts where nothing moves ───────────────────────────────────────────
    scenario('nothing moves');
    for (const text of ['[]', '', 'not json', '"ab"', '[null]', '[1]', '["x"]', '[[]]', '[{}]', '[{"kind":""}]', '[{"kind":0,"eventId":"e"}]', '[{"kind":null}]']) {
      const { moved } = moveOf(text);
      if (moved !== 0) throw new Error(`moved from ${text}`);
      said(text, []);
    }

    // ── one entry: its counter and its deadline ─────────────────────────────
    scenario('one entry, counter and deadline');
    const singles: Rec[] = [
      RSVP('e1'),
      RSVP('e1', { attempts: 2 }),
      RSVP('e1', { attempts: 1.5 }),
      RSVP('e1', { attempts: 0 }),
      RSVP('e1', { attempts: -3 }),
      RSVP('e1', { attempts: null }),
      RSVP('e1', { attempts: 'x' }),
      RSVP('e1', { triesUntil: FIXED_NOW + HOUR }),
      RSVP('e1', { triesUntil: FIXED_NOW - HOUR }),
      RSVP('e1', { triesUntil: String(FIXED_NOW + HOUR) }),
      RSVP('e1', { triesUntil: null }),
      RSVP('e1', { attempts: 3, triesUntil: FIXED_NOW + 2 * HOUR }),
      RSVP('e1', { ackId: 'ob-1', attempts: 1, triesUntil: FIXED_NOW + HOUR }),
      { kind: 'invite_cancel', eventId: 'e9', cancel: { _t: 'calendar_invite_cancel', eventId: 'e9' }, attempts: 2 },
    ];
    const refused: string[] = [];
    for (const item of singles) {
      const text = j([item]);
      // The park itself refuses a counter the pot cannot hold (`delivery:
      // tried`) — the old move threw there and still does; nothing to see.
      let seen: ReturnType<typeof moveOf>;
      try { seen = moveOf(text); } catch (e) { if (!String(e).includes('delivery: tried')) throw e; refused.push(text); continue; }
      const { moved, pot } = seen;
      const alone = parkedAlone(item);
      if (moved !== 1 || pot.length !== 1 || alone.length !== 1) throw new Error(`one entry did not move as one: ${text}`);
      const count = (e: Rec) => (typeof e.attempts === 'number' ? e.attempts : 0);
      const notes = count(pot[0]) - count(alone[0]);
      const until = pot[0].triesUntil !== alone[0].triesUntil ? pot[0].triesUntil : null;
      said(text, [{ item, notes, until }]);
    }

    // ── several entries: which move ─────────────────────────────────────────
    scenario('several entries');
    const many: unknown[][] = [
      [RSVP('a'), null, RSVP('b'), 'x', { eventId: 'c' }, RSVP('d')],
      [{ kind: 'rsvp' }, RSVP('z')],
    ];
    for (const list of many) {
      const text = j(list);
      const { moved, pot } = moveOf(text);
      const kept = list.filter((x) => !!x && typeof x === 'object' && !!(x as Rec).kind) as Rec[];
      if (moved !== kept.length) throw new Error(`moved ${moved} of ${text}`);
      if (pot.length > kept.length) throw new Error(`the pot holds more than moved: ${text}`);
      said(text, kept.map((item) => ({ item, notes: 0, until: null })));
    }

    return {
      note: 'Card 5 invitation queue (4460ct): each step is part invitations\' question legacy with the old text a (day-core.ts marks) and the answer r ({"v":[{item, notes, until}…]}), derived from what migrateLegacyCalendarQueue visibly did. The clock stands at 2026-10-21T12:00:00.000Z.',
      sources: ['src/app/lib/calendar-invitations.ts', 'src/app/lib/day-core.ts'],
      refused,
      scenarios,
    };
  } finally {
    (globalThis as Rec).Date = RealDate;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    console.warn = realWarn;
    console.error = realError;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((st) => /"notes":[1-9]/.test(st.r))) problems.push('day-invitation-queue: no counter carried');
  if (!steps.some((st) => /"until":\d/.test(st.r))) problems.push('day-invitation-queue: no deadline carried');
  if (steps.length < 25) problems.push(`day-invitation-queue: only ${steps.length} steps`);
  return problems;
}
