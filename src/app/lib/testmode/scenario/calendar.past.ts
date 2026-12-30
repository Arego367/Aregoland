import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay, askDay } from '@/app/lib/day-core';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { toDateStr } from '@/app/lib/calendar-grid';
import { CAL_EVENTS_KEY } from '@/app/lib/calendar-keys';
import { INVITATIONS_KEY } from '@/app/lib/calendar-invitations';
import { TASKS_KEY } from '@/app/lib/tasks';
import { TASK_LISTS_KEY } from '@/app/lib/tasks-sync';
import { REWARD_CONFIG_KEY } from '@/app/lib/task-rewards';
import { PAST_KEY, PAST_SINCE_KEY, type PastCounts, type PastSettings } from '@/app/lib/past';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import i18n from '@/i18n/i18n';
import { createElement } from 'react';
import { flushSync } from 'react-dom';

/**
 * 7048 (card 5 5.89): what is over in Alltag, and its deletion after a period.
 * `rows` — a past appointment, a done task and a ticked-off list stand in
 * their tab, a repeated one once with its latest past time, what is still to
 * come or open not; `month` — no view merges done tasks into the calendar any
 * more; `sweep` — what is older than the period goes, a series loses only its
 * old times; `stays` — a list with something open, what was entered later and
 * what is younger stay; `points` — a deleted task's points stand on; `off` —
 * switched off nothing goes, and a new device waits a week; `page` — the
 * switch and the period stand in Einstellungen › Alltag › Vergangenes.
 * Example records only: the stores are swapped for them and put back within
 * one synchronous turn and the core is asked directly, so nothing is rendered,
 * told to the other devices or to anybody else.
 */
const STORES = [CAL_EVENTS_KEY, INVITATIONS_KEY, TASKS_KEY, TASK_LISTS_KEY, REWARD_CONFIG_KEY, PAST_KEY, PAST_SINCE_KEY] as const;

type Rec = Record<string, unknown>;
type Months = { month: string; rows: (Rec & { id: string })[] }[];

/** One call of the core with this device's clock; what it wants told to others is dropped. */
function core<T>(act: boolean, q: string, args: Rec = {}): T {
  const map = () => Object.create(null) as Record<string, unknown>;
  const clock = { walls: map(), days: map(), parses: map(), provens: map() };
  for (let i = 0; i < 1000; i++) {
    const done = (act ? actDay : askDay)<{ need?: { k: string; t: string }[]; ret?: T; error?: string }>('tasks', q, {
      myDeviceId: 'testlauf-ich', own: [], held: [], now: '12:00', invited: [], localToday: toDateStr(new Date()), ...args, clock,
    });
    if (!done.need) {
      if (done.error !== undefined) throw new Error(done.error);
      return done.ret as T;
    }
    for (const n of done.need) {
      const ms = Date.parse(n.t);
      if (n.k === 'proven') clock.provens[n.t] = false;
      else if (n.k === 'day') clock.days[n.t] = Number.isNaN(ms) ? null : toDateStr(new Date(ms));
      else (n.k === 'wall' ? clock.walls : clock.parses)[n.t] = Number.isNaN(ms) ? null : ms;
    }
  }
  throw new Error(`der Kern fragt bei ${q} ohne Ende`);
}

/** Runs `look` over these records; the person's own stores are back before anything else runs. */
function over<T>(stores: Partial<Record<(typeof STORES)[number], unknown>>, look: (read: (key: (typeof STORES)[number]) => Rec[]) => T): T {
  const kept = STORES.map((key) => [key, readLocal(key)] as const);
  try {
    for (const key of STORES) {
      if (stores[key] === undefined) dropLocal(key);
      else writeLocal(key, JSON.stringify(stores[key]));
    }
    return look((key) => JSON.parse(readLocal(key) ?? '[]') as Rec[]);
  } finally {
    for (const [key, text] of kept) {
      if (text === null) dropLocal(key);
      else writeLocal(key, text);
    }
  }
}

const day = (back: number) => {
  const d = new Date();
  return toDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 12));
};
const stamp = (back: number) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 12).toISOString();
};
const event = (id: string, back: number, more: Rec = {}): Rec =>
  ({ id, title: id, date: day(back), startTime: '10:00', endTime: '11:00', duration: 60, color: '#3b82f6', enteredAt: stamp(back + 1), updatedAt: stamp(back + 1), ...more });
const task = (id: string, back: number, more: Rec = {}): Rec =>
  ({ id, title: id, status: 'done', createdAt: stamp(back + 1), updatedAt: stamp(back), completedAt: stamp(back), ...more });
const SET = { on: true, months: 12, seen: true, setAt: stamp(1) };
const ids = (months: Months) => months.flatMap((m) => m.rows.map((r) => r.id));
const same = (what: string, got: string[], want: string[]) => {
  if ([...got].sort().join(',') !== [...want].sort().join(',')) throw new Error(`${what}: ${got.join(', ') || 'nichts'} statt ${want.join(', ') || 'nichts'}`);
};

/** Older than a year and younger: two of each kind, a daily series, lists ticked, open and empty. */
function records() {
  return {
    [CAL_EVENTS_KEY]: [
      event('alt', 500), event('jung', 20), event('kommt', -5), event('spaet-eingetragen', 500, { enteredAt: stamp(3) }),
      event('reihe', 500, { rrule: 'FREQ=DAILY' }), event('reihe-zu-ende', 500, { rrule: 'FREQ=DAILY;COUNT=5' }),
    ],
    [TASKS_KEY]: [
      task('t-alt', 500), task('t-alt-unter', 500, { parentTaskId: 't-alt' }), task('t-jung', 20), task('t-offen', 500, { status: 'open', completedAt: undefined }),
      task('l1-a', 450, { listId: 'l-alt' }), task('l1-b', 440, { listId: 'l-alt' }),
      task('l2-a', 450, { listId: 'l-offen' }), task('l2-b', 450, { listId: 'l-offen', status: 'open', completedAt: undefined }),
      task('l3-a', 450, { listId: 'l-benutzt' }), task('l3-b', 10, { listId: 'l-benutzt' }),
    ],
    [TASK_LISTS_KEY]: ['l-alt', 'l-offen', 'l-benutzt', 'l-leer'].map((id) => ({ id, title: id, createdAt: stamp(500), updatedAt: stamp(500) })),
    [PAST_KEY]: SET,
  };
}

export default scenarioOf({
  id: 'calendar.past',
  texts: {
    title: 'Alltag: Vergangenes ansehen und nach einem Jahr löschen',
    steps: {
      rows: 'Termine, Aufgaben und Listen stehen in ihrem Reiter, Wiederkehrendes einmal',
      month: 'Erledigte Aufgaben stehen nicht mehr im Kalender',
      sweep: 'Was älter als ein Jahr ist, wird gelöscht, eine Reihe verliert nur ihre alten Male',
      stays: 'Offene Listen, später Eingetragenes und Jüngeres bleiben',
      points: 'Die Punkte einer gelöschten Aufgabe bleiben',
      off: 'Ausgeschaltet wird nichts gelöscht, ein neues Gerät wartet eine Woche',
      page: 'Schalter und Frist stehen in den Einstellungen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('rows', async () => {
      const got = over(records(), () => (['events', 'tasks', 'lists'] as const).map((tab) => core<Months>(false, 'pastRows', { tab })));
      same('Termine', ids(got[0]), ['alt', 'jung', 'spaet-eingetragen', 'reihe', 'reihe-zu-ende']);
      same('Aufgaben', ids(got[1]), ['t-alt', 't-jung']);
      same('Listen', ids(got[2]), ['l-alt', 'l-benutzt']);
      const months = got[0].map((m) => m.month);
      if (months.join() !== [...new Set(months)].sort().reverse().join()) throw new Error(`die Monate stehen als ${months.join(', ')}`);
      const row = (id: string) => got[0].flatMap((m) => m.rows).find((r) => r.id === id);
      if (row('reihe')?.date !== day(0)) throw new Error(`die Reihe steht am ${String(row('reihe')?.date)} statt an ihrem letzten Mal ${day(0)}`);
      if (row('reihe-zu-ende')?.date !== day(496)) throw new Error(`die beendete Reihe steht am ${String(row('reihe-zu-ende')?.date)} statt am ${day(496)}`);
    });
    await ctx.step('month', async () => {
      let still = true;
      try {
        over(records(), () => core(false, 'doneEvents', { from: day(600), to: day(0) }));
      } catch {
        still = false;
      }
      if (still) throw new Error('der Kern legt erledigte Aufgaben noch in den Kalender');
    });
    const swept = () => over(records(), (read) => {
      const going = core<PastCounts>(false, 'pastGoing', { months: 12 });
      const gone = core<PastCounts>(true, 'pastSweep');
      return { going, gone, events: read(CAL_EVENTS_KEY), tasks: read(TASKS_KEY), lists: read(TASK_LISTS_KEY), again: core<PastCounts>(true, 'pastSweep') };
    });
    await ctx.step('sweep', async () => {
      const s = swept();
      const said = (c: PastCounts) => `${c.events} Termine, ${c.tasks} Aufgaben, ${c.lists} Listen`;
      if (said(s.gone) !== said({ events: 2, tasks: 1, lists: 1 })) throw new Error(`gelöscht: ${said(s.gone)}`);
      if (said(s.going) !== said(s.gone)) throw new Error(`angekündigt waren ${said(s.going)}, gelöscht ${said(s.gone)}`);
      if (said(s.again) !== said({ events: 0, tasks: 0, lists: 0 })) throw new Error(`beim zweiten Mal ging noch etwas: ${said(s.again)}`);
      for (const id of ['alt', 'reihe-zu-ende', 't-alt', 't-alt-unter', 'l1-a', 'l1-b', 'l-alt']) {
        if ([...s.events, ...s.tasks, ...s.lists].some((r) => r.id === id)) throw new Error(`„${id}“ steht noch da`);
      }
      const series = s.events.find((e) => e.id === 'reihe');
      if (!series) throw new Error('die laufende Reihe ist weg');
      const starts = askDay<string[]>('span', 'starts', { ev: series, rangeStart: day(500), rangeEnd: day(0) });
      if (!starts.length || starts[0] < day(367) || starts[starts.length - 1] !== day(0)) throw new Error(`die Reihe steht von ${starts[0]} bis ${starts[starts.length - 1]}`);
    });
    await ctx.step('stays', async () => {
      const s = swept();
      same('Termine', s.events.map((e) => String(e.id)), ['jung', 'kommt', 'spaet-eingetragen', 'reihe']);
      same('Aufgaben', s.tasks.map((t) => String(t.id)), ['t-jung', 't-offen', 'l2-a', 'l2-b', 'l3-a', 'l3-b']);
      same('Listen', s.lists.map((l) => String(l.id)), ['l-offen', 'l-benutzt', 'l-leer']);
    });
    await ctx.step('points', async () => {
      const reward = { enabled: true, preset: 'custom', scheme: { weeklyBonus: 0, weeklyGoalDays: 7, taskPoints: 3 } };
      const ledger = over({ ...records(), [REWARD_CONFIG_KEY]: reward }, () => {
        core(true, 'pastSweep');
        return JSON.parse(readLocal(REWARD_CONFIG_KEY) ?? '{}') as { ledger?: unknown };
      }).ledger;
      if (!ledger || JSON.stringify(ledger).length < 5) throw new Error('die Woche der gelöschten Aufgabe wurde nicht festgeschrieben');
    });
    await ctx.step('off', async () => {
      const none = (what: string, c: PastCounts) => {
        if (c.events + c.tasks + c.lists) throw new Error(`${what} wurden ${c.events + c.tasks + c.lists} Einträge gelöscht`);
      };
      none('Ausgeschaltet', over({ ...records(), [PAST_KEY]: { ...SET, on: false } }, () => core<PastCounts>(true, 'pastSweep')));
      none('Auf einem neuen Gerät', over({ ...records(), [PAST_KEY]: undefined }, () => core<PastCounts>(true, 'pastSweep')));
      const fresh = over({}, () => core<PastSettings>(false, 'pastSettings'));
      if (!fresh.on || fresh.months !== 12 || fresh.choices.join() !== '6,12,24') throw new Error(`von selbst eingestellt: ${JSON.stringify(fresh)}`);
    });
    await ctx.step('page', async () => {
      const { default: CalendarSettingsTab } = await import('@/app/components/settings/CalendarSettingsTab');
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden');
      const noop = () => {};
      try {
        flushSync(() => root.render(createElement(CalendarSettingsTab, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, page: 'past' })));
        const text = host.textContent ?? '';
        if (!host.querySelector('[role="switch"]') || !text.includes(i18n.t('past.autoSwitch'))) throw new Error('der Schalter „Vergangenes automatisch löschen“ fehlt');
        if (text.includes(i18n.t('past.view'))) throw new Error('vom Zahnrad der Seite aus steht „Vergangenes ansehen“ da');
      } finally { done(); }
    });
  },
});
