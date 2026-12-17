/**
 * Who is woken and how, part 3: the resend wake (4454ax, card 0 part
 * `delivery`): written by the web's own `resend-wake.ts` —
 *
 *   * which waiting rooms get a look, once per target, and when (the first
 *     look, a capped target that is still absent: none);
 *   * a look: a connected room forgets its count, only an absent peer with a
 *     live item is knocked, never above twelve knocks per absence, never more
 *     than one a minute across all targets, not before the target's own next
 *     wake-up is due;
 *   * a knock that was not sent („Netzfehler") gives its count back; the next
 *     look comes after the gap or the target's next due wake-up;
 *   * 5579: a target's knocks of one absence spread out — the first at once,
 *     then 1, 2, 4, 8, 16, 30 … minutes after the last (kept with the count);
 *   * the counts kept across a restart for seven days, dropped when the line
 *     came back (the sweep every minute) or a stored count is broken.
 *
 * Driven through the module's own seams (`deps`) on a set clock: its timers
 * run by hand, presence, connection, live items, next wake-ups and the
 * knocks' answers scripted. Each step records the knocks made, the timers set
 * and cleared and every stored count. Since 4454ax the decisions are the
 * core's; the committed file is the web's behaviour from before
 * (`core/tests/vectors_resend_wake.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const M = 60_000;
const room = (peer: string) => `me:${peer}`;

type Step =
  | { op: 'new'; kept?: unknown; throws?: boolean; gap?: number; first?: number }
  | { op: 'consider'; rooms: string[] }
  | { op: 'start' }
  | { op: 'stop' }
  | { op: 'set'; absent?: Record<string, boolean>; connected?: Record<string, boolean>; live?: Record<string, boolean>; due?: Record<string, number>; answers?: Record<string, string[]>; waiting?: string[] }
  | { op: 'advance'; by: number };

const STEPS: Step[] = [
  { op: 'new', kept: { a: { roomId: room('a'), count: 3, since: T0 - M }, old: { roomId: room('old'), count: 2, since: T0 - 8 * 24 * 60 * M }, broken: { roomId: 7, count: 1, since: T0 }, zero: { roomId: room('zero'), count: 0, since: T0 }, cap: { roomId: room('cap'), count: 12, since: T0 } } },
  { op: 'set', absent: { [room('a')]: true, [room('b')]: true, [room('cap')]: true, [room('c')]: false }, live: { a: true, b: true, cap: true, c: true } },
  { op: 'consider', rooms: [room('a'), room('b'), room('a'), 'nopair', room('cap'), room('c')] },
  { op: 'advance', by: 5000 },
  { op: 'advance', by: M },
  { op: 'advance', by: M },
  { op: 'set', answers: { b: ['Netzfehler'] } },
  { op: 'advance', by: 2 * M },
  { op: 'set', due: { a: 10 * M } },
  { op: 'advance', by: 3 * M },
  { op: 'set', connected: { [room('a')]: true } },
  { op: 'advance', by: 10 * M },
  { op: 'set', connected: { [room('a')]: false }, live: { b: false } },
  { op: 'advance', by: 5 * M },
  { op: 'set', waiting: [room('b'), room('d'), room('cap')], absent: { [room('d')]: true }, live: { b: true, d: true } },
  { op: 'start' },
  { op: 'start' },
  { op: 'advance', by: 61_000 },
  { op: 'set', connected: { [room('d')]: true } },
  { op: 'advance', by: 61_000 },
  { op: 'set', connected: { [room('d')]: false } },
  { op: 'advance', by: 30 * M },
  // 5579: the gaps grow to half an hour — four hours more reach the cap of twelve
  { op: 'advance', by: 4 * 60 * M },
  { op: 'stop' },
  { op: 'consider', rooms: [room('e')] },
  { op: 'advance', by: 2 * M },
  // a second page: the counts it finds, a store that throws, a tight gap
  { op: 'new', throws: true, gap: 1000, first: 0 },
  { op: 'set', absent: { [room('f')]: true }, live: { f: true }, due: { a: 0 }, answers: { f: ['403', 'Netzfehler', '200'] } },
  { op: 'consider', rooms: [room('f')] },
  { op: 'advance', by: 1 },
  { op: 'advance', by: 61_000 },
  { op: 'advance', by: 61_000 },
  { op: 'advance', by: 61_000 },
];

export async function build() {
  const env = installEnv('resend-wake-vectors-4454');
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const rw = await import('../../../src/app/lib/resend-wake');
    const N = (await import('../../../src/app/lib/delivery-rest-rules')).deliveryNumbers(); // 5987i: the core's numbers
    let clock = T0;
    type Timer = { id: number; at: number; fn: () => Promise<void> };
    let timers: Timer[] = [];
    let next = 1;
    const absent: Record<string, boolean> = {};
    const connected: Record<string, boolean> = {};
    const live: Record<string, boolean> = {};
    const due: Record<string, number> = {};
    const answers: Record<string, string[]> = {};
    let waiting: string[] = [];
    let seen: { knocks: unknown[]; set: number[]; cleared: number; saved: string[] } = { knocks: [], set: [], cleared: 0, saved: [] };
    const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
    let waker: ReturnType<typeof rw.createResendWaker> | null = null;
    const make = (s: Extract<Step, { op: 'new' }>) => rw.createResendWaker({
      now: () => clock,
      presence: (r) => (absent[r] ? 'absent' : 'present') as never,
      connected: (r) => connected[r] === true,
      targetOfRoom: (r) => (r.startsWith('me:') ? r.slice(3) : null),
      hasLiveItem: async (t) => live[t] === true,
      nextWakeDueAt: (t, now) => now + (due[t] ?? 0),
      knock: async (t, nth) => { seen.knocks.push({ target: t, nth, at: clock }); return (answers[t] ?? []).shift() ?? '200'; },
      minGapMs: s.gap ?? 30_000,
      firstLookMs: s.first ?? 2000,
      listWaitingRooms: async () => [...waiting],
      setTimer: (fn, ms) => { const t = { id: next++, at: clock + ms, fn }; timers.push(t); seen.set.push(ms); return t.id; },
      clearTimer: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) { timers.splice(i, 1); seen.cleared++; } },
      spentStore: {
        load: () => { if (s.throws) throw new Error('unreadable'); return JSON.parse(JSON.stringify(s.kept ?? {})); },
        save: (spent) => { seen.saved.push(JSON.stringify(spent)); },
      },
    });
    const steps = [];
    for (const s of STEPS) {
      seen = { knocks: [], set: [], cleared: 0, saved: [] };
      switch (s.op) {
        case 'new': timers = []; waker = make(s); break;
        case 'consider': waker!.consider(s.rooms); break;
        case 'start': waker!.start(); break;
        case 'stop': waker!.stop(); break;
        case 'set':
          Object.assign(absent, s.absent ?? {}); Object.assign(connected, s.connected ?? {}); Object.assign(live, s.live ?? {}); Object.assign(due, s.due ?? {});
          for (const [t, l] of Object.entries(s.answers ?? {})) answers[t] = [...l];
          if (s.waiting) waiting = s.waiting;
          break;
        case 'advance': {
          const until = clock + s.by;
          for (;;) {
            timers.sort((x, y) => x.at - y.at || x.id - y.id);
            const t = timers[0];
            if (!t || t.at > until) break;
            timers.shift();
            clock = t.at;
            await t.fn();
            await settle();
          }
          clock = until;
          break;
        }
      }
      await settle();
      steps.push({ args: JSON.stringify(s), now: clock, ...seen, timers: timers.length });
    }
    return {
      about: 'the resend wake (4454ax, card 0 part `delivery`)',
      perMinute: N.resendWakePerMinute, perAbsence: N.resendKnocksPerAbsence, keepMs: N.resendCountKeepMs, sweepMs: N.resendSweepMs,
      backoffFirstMs: N.resendBackoffFirstMs, backoffMaxMs: N.resendBackoffMaxMs,
      steps,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => s.knocks.length > 0)) bad.push('resend-wake: nobody was ever knocked');
  return bad;
}
