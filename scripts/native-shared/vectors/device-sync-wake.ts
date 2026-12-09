/**
 * Who of the own siblings is woken now (5985b, card 0 §0.134.8, start
 * module): `device-sync-wake.ts`, the rules of the device sync's
 * `wakeOwnDevices` and its kept heal counts, driven as the manager drives
 * them — the state (the window's send times, the last wake-up per sibling,
 * the kept text) carried from call to call:
 *
 *   * the plain wake: each sibling at most every 30 s, never this device;
 *   * the budget: 30 per 61 s, the longest waiting first, the timer for the
 *     rest (not when one is armed), the rest once the window frees up;
 *   * the heal tick: the doubling pause from 30 s to 30 min, ten per absence,
 *     a pause running from a kept heal wake-up of an earlier run;
 *   * the kept counts as stored: unreadable text, a list, entries without
 *     numbers, odd numbers, one past 7 days forgotten (and written);
 *   * no signing key: nothing sent, nothing stamped, no timer;
 *   * no known device; a meeting dropping a count (`healDrop`).
 *
 * Each step records the ask and the answer as JSON text; the last wake-up
 * per sibling is a lookup table, so its members are written sorted.
 */

import { installEnv } from './env';

type Rec = Record<string, unknown>;

const ME = 'AL-WAKE-ME-0000';
const S = 1_000;
const MIN = 60 * S;
const DAY = 24 * 60 * MIN;
const T0 = 1_792_583_940_000;
const sib = (n: number) => `AL-WAKE-SIB-${String(n).padStart(4, '0')}`;

interface State {
  known: string[];
  sentAt: number[];
  wakeAt: Record<string, number>;
  heal: string | null;
  timer: boolean;
}

type Step =
  | { op: 'wake'; at: number; heal?: boolean; key?: boolean }
  | { op: 'drop'; at: number; peer: string }
  | { op: 'store'; text: string | null }
  | { op: 'known'; ids: string[] }
  | { op: 'timer'; on: boolean };

interface Run {
  label: string;
  known: string[];
  steps: Step[];
}

const few = [ME, sib(1), sib(2), sib(3)];
const many = [sib(0), ...Array.from({ length: 40 }, (_, i) => sib(i + 1)), ME];

function healTicks(from: number, count: number, every: number): Step[] {
  return Array.from({ length: count }, (_, i): Step => ({ op: 'wake', at: from + i * every, heal: true }));
}

const RUNS: Run[] = [
  {
    label: 'the plain wake: 30 s per sibling, never this device',
    known: few,
    steps: [
      { op: 'wake', at: T0 }, { op: 'wake', at: T0 + 10 * S }, { op: 'wake', at: T0 + 29_999 }, { op: 'wake', at: T0 + 30 * S },
      { op: 'wake', at: T0 + 45 * S }, { op: 'known', ids: [ME, sib(3), sib(4), sib(1)] }, { op: 'wake', at: T0 + 46 * S },
      { op: 'wake', at: T0 + 61 * S }, { op: 'wake', at: T0 + 200 * S },
    ],
  },
  {
    label: 'the budget: 30 per 61 s, the longest waiting first, one timer for the rest',
    known: many,
    steps: [
      { op: 'wake', at: T0 }, { op: 'timer', on: true }, { op: 'wake', at: T0 + 31 * S }, { op: 'timer', on: false },
      { op: 'wake', at: T0 + 40 * S }, { op: 'wake', at: T0 + 61_250 }, { op: 'wake', at: T0 + 62 * S }, { op: 'wake', at: T0 + 92 * S },
      { op: 'wake', at: T0 + 125 * S }, { op: 'wake', at: T0 + 200 * S },
    ],
  },
  {
    label: 'the heal tick: a doubling pause, ten per absence, then silence',
    known: [ME, sib(1)],
    steps: [{ op: 'store', text: null }, ...healTicks(T0, 260, 30 * S), { op: 'wake', at: T0 + 260 * 30 * S }],
  },
  {
    label: 'the heal tick and the plain wake side by side; a meeting starts over',
    known: [ME, sib(1), sib(2)],
    steps: [
      { op: 'store', text: '' },
      ...healTicks(T0, 12, 30 * S),
      { op: 'wake', at: T0 + 12 * 30 * S },
      { op: 'drop', at: T0 + 13 * 30 * S, peer: sib(1) },
      ...healTicks(T0 + 14 * 30 * S, 6, 30 * S),
      { op: 'drop', at: T0 + 21 * 30 * S, peer: 'AL-NEVER-WOKEN' },
    ],
  },
  {
    label: 'a kept count from an earlier run: the pause runs from its last heal wake-up',
    known: [ME, sib(1), sib(2), sib(3)],
    steps: [
      { op: 'store', text: JSON.stringify({ [sib(1)]: { count: 3, since: T0 - 10 * MIN, at: T0 - 2 * MIN }, [sib(2)]: { count: 10, since: T0 - 3 * MIN, at: T0 - MIN }, [sib(3)]: { count: 1, since: T0 - 8 * DAY, at: T0 - 7 * DAY } }) },
      { op: 'wake', at: T0, heal: true }, { op: 'wake', at: T0 + 2 * MIN, heal: true }, { op: 'wake', at: T0 + 2 * MIN + S }, { op: 'wake', at: T0 + 2 * MIN + 30 * S, heal: true },
    ],
  },
  {
    label: 'kept text as stored: unreadable, a list, entries without numbers, odd numbers',
    known: [ME, '0', '1', sib(1), sib(2), sib(3), sib(4), sib(5)],
    steps: [
      { op: 'store', text: '{not json' }, { op: 'wake', at: T0, heal: true },
      { op: 'store', text: '[{"count":1,"since":1792583900000,"at":1792583900000},null,5]' }, { op: 'wake', at: T0 + 10 * S, heal: true },
      { op: 'store', text: JSON.stringify({ [sib(1)]: { count: '2', since: T0, at: T0 }, [sib(2)]: { count: 2, since: T0 }, [sib(3)]: null, [sib(4)]: { count: -1, since: T0 - MIN, at: T0 - 20 * S, extra: true }, [sib(5)]: { count: 2.5, since: T0 - 7 * DAY, at: T0 - 5 * MIN }, '1': { count: 0, since: T0, at: 0 } }) },
      { op: 'wake', at: T0 + 20 * S, heal: true }, { op: 'wake', at: T0 + 20 * S + 1, heal: true },
      { op: 'store', text: '"text"' }, { op: 'wake', at: T0 + 40 * S, heal: true },
      { op: 'store', text: 'null' }, { op: 'wake', at: T0 + 50 * S, heal: true },
      { op: 'store', text: '{"a":{"count":1e3,"since":1.5,"at":-0}}' }, { op: 'wake', at: T0 + 60 * S, heal: true },
    ],
  },
  {
    label: 'kept counts forgotten after 7 days',
    known: [ME, sib(1), sib(2)],
    steps: [
      { op: 'store', text: JSON.stringify({ [sib(1)]: { count: 10, since: T0 - 7 * DAY, at: T0 - MIN }, [sib(2)]: { count: 10, since: T0 - 7 * DAY - 1, at: T0 - MIN } }) },
      { op: 'wake', at: T0 }, { op: 'wake', at: T0 + S, heal: true }, { op: 'wake', at: T0 + 2 * S, heal: true },
      { op: 'drop', at: T0 + 7 * DAY + S, peer: sib(2) },
      { op: 'store', text: JSON.stringify({ [sib(1)]: { count: 4, since: T0 - 8 * DAY, at: T0 } }) },
      { op: 'drop', at: T0, peer: sib(2) },
    ],
  },
  {
    label: 'no signing key: nothing sent, nothing stamped, no timer',
    known: many,
    steps: [
      { op: 'store', text: JSON.stringify({ [sib(1)]: { count: 1, since: T0 - 8 * DAY, at: T0 - 8 * DAY } }) },
      { op: 'wake', at: T0, key: false }, { op: 'wake', at: T0 + S, heal: true, key: false }, { op: 'wake', at: T0 + 2 * S, heal: true },
    ],
  },
  {
    label: 'no known device, and only this device',
    known: [],
    steps: [
      { op: 'store', text: '{"x":{"count":1,"since":0,"at":0}}' }, { op: 'wake', at: T0 }, { op: 'wake', at: T0, heal: true },
      { op: 'known', ids: [ME] }, { op: 'wake', at: T0 + S }, { op: 'wake', at: T0 + 2 * S, heal: true },
    ],
  },
];

/** An ask or an answer as text, the lookup table's members sorted. */
function answerText(a: Rec): string {
  const wakeAt = a.wakeAt as Record<string, number>;
  const sorted = Object.fromEntries(Object.keys(wakeAt).sort().map((k) => [k, wakeAt[k]]));
  return JSON.stringify({ ...a, wakeAt: sorted });
}

export async function build() {
  const env = installEnv('device-sync-wake-5985b');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  const { wakePlan, healDrop } = await import('../../../src/app/lib/device-sync-wake');
  const runs = RUNS.map((run) => {
    const st: State = { known: [...run.known], sentAt: [], wakeAt: {}, heal: null, timer: false };
    let stored: string | null = null;
    const steps = run.steps.map((s) => {
      let ask: Rec | null = null;
      let answer: string | null = null;
      let wrote: string | null = null;
      switch (s.op) {
        case 'store': stored = s.text; st.heal = null; break;
        case 'known': st.known = [...s.ids]; break;
        case 'timer': st.timer = s.on; break;
        case 'wake': {
          const heal = !!s.heal;
          if (heal && st.heal === null) st.heal = stored ?? '';
          ask = { known: st.known, own: ME, now: s.at, sentAt: st.sentAt, wakeAt: st.wakeAt, heal, healText: st.heal, key: s.key !== false, timer: st.timer };
          const a = wakePlan(JSON.parse(JSON.stringify(ask)));
          answer = answerText(a as unknown as Rec);
          st.sentAt = a.sentAt;
          st.wakeAt = a.wakeAt;
          st.heal = a.healText;
          if (a.save && a.healText !== null) { stored = a.healText; wrote = a.healText; }
          if (a.timerMs !== null) st.timer = true;
          break;
        }
        case 'drop': {
          if (st.heal === null) st.heal = stored ?? '';
          ask = { text: st.heal, peer: s.peer, now: s.at };
          const a = healDrop(st.heal, s.peer, s.at);
          answer = JSON.stringify(a);
          st.heal = a.healText;
          if (a.save) { stored = a.healText; wrote = a.healText; }
          break;
        }
      }
      return { step: JSON.stringify(s), ask: ask ? (s.op === 'wake' ? answerText(ask) : JSON.stringify(ask)) : null, answer, wrote };
    });
    return { label: run.label, steps };
  });
  return {
    about: 'who of the own siblings is woken now (5985b, card 0 §0.134.8): device-sync-wake.ts wakePlan / healDrop',
    me: ME,
    runs,
    sources: ['src/app/lib/device-sync-wake.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  const answers = doc.runs.flatMap((r) => r.steps.map((s) => s.answer ?? ''));
  if (!answers.some((a) => a.includes('"timerMs":') && !a.includes('"timerMs":null'))) bad.push('device-sync-wake: no timer was ever armed');
  if (!doc.runs.some((r) => r.steps.some((s) => s.wrote))) bad.push('device-sync-wake: no kept count was ever written');
  if (!answers.some((a) => /"send":\["[^\]]+","/.test(a))) bad.push('device-sync-wake: never more than one sibling woken at once');
  return bad;
}
