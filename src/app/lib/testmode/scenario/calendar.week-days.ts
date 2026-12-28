import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay } from '@/app/lib/day-core';
import { loadDaysConfig, saveDaysConfig } from '@/app/lib/days-config';
import { computeRollingDates, computeRollingDatesBefore, toDateStr } from '@/app/lib/calendar-grid';

/**
 * 5006 (card 5 5.2, 5.71): „Woche" shows 1 to 7 days side by side. `count` —
 * 6 and 7 are kept as set, more than 7 comes back as 7 and less than 1 as 1.
 * `weekdays` — one weekday in or out leaves the rest, the last one stays;
 * `hours` — an hour that would pass the other takes it along (4477ahd).
 * `rolling` — with 7 every day the view starts on the chosen day (not on
 * Monday) and shows 7 days in a row; with only Mo–Fr picked the seven are
 * workdays. `paging` — „Weiter" goes on behind the last shown day and
 * „Zurück" ends on the day before the first, by the set count. The stored
 * setting is put back at the end.
 */
export default scenarioOf({
  id: 'calendar.week-days',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const before = loadDaysConfig();
    const every = [0, 1, 2, 3, 4, 5, 6];
    try {
      await ctx.step('count', async () => {
        for (const [set, read] of [[6, 6], [7, 7], [9, 7], [0, 1]] as const) {
          saveDaysConfig({ ...before, count: set, selectedDays: every });
          const got = loadDaysConfig().count;
          if (got !== read) throw new Error(`eingestellt ${set} Tage, gelesen ${got} statt ${read}`);
        }
      });
      const change = (set: Record<string, unknown>) => {
        actDay('days', 'set', { set });
        return loadDaysConfig();
      };
      await ctx.step('weekdays', async () => {
        saveDaysConfig({ count: 4, selectedDays: [1, 3], startHour: 6, endHour: 20 });
        const more = change({ toggleDay: 0 });
        if (more.selectedDays.join() !== '0,1,3') throw new Error(`Montag dazu: ${more.selectedDays.join()} statt 0,1,3`);
        if (more.count !== 4 || more.startHour !== 6 || more.endHour !== 20) throw new Error(`ein Wochentag ändert anderes mit: ${JSON.stringify(more)}`);
        change({ toggleDay: 1 });
        change({ toggleDay: 3 });
        const last = change({ toggleDay: 0 });
        if (last.selectedDays.join() !== '0') throw new Error(`der letzte Wochentag lässt sich abwählen: ${JSON.stringify(last.selectedDays)}`);
      });
      await ctx.step('hours', async () => {
        saveDaysConfig({ startHour: 8, endHour: 18 });
        const later = change({ startHour: 20 });
        if (later.startHour !== 20 || later.endHour !== 21) throw new Error(`Von 20 bei Bis 18: ${later.startHour}–${later.endHour} statt 20–21`);
        const earlier = change({ endHour: 5 });
        if (earlier.startHour !== 4 || earlier.endHour !== 5) throw new Error(`Bis 5 bei Von 20: ${earlier.startHour}–${earlier.endHour} statt 4–5`);
        const whole = change({ startHour: 0, endHour: 24 });
        if (whole.startHour !== 0 || whole.endHour !== 24) throw new Error(`Ganzer Tag: ${whole.startHour}–${whole.endHour}`);
      });
      // A Wednesday, so a start on Monday would show.
      const wed = new Date(2026, 10, 18);
      await ctx.step('rolling', async () => {
        const days = computeRollingDates(wed, 7, every).map(toDateStr);
        const want = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'];
        if (days.join() !== want.join()) throw new Error(`7 Tage ab Mittwoch: ${days.join(', ')} statt ab dem gewählten Tag`);
        const work = computeRollingDates(wed, 7, [0, 1, 2, 3, 4]).map(toDateStr);
        if (work.length !== 7 || work.some((d) => { const w = new Date(`${d}T12:00:00`).getDay(); return w === 0 || w === 6; })) {
          throw new Error(`7 Tage nur Mo–Fr: ${work.join(', ')}`);
        }
        if (work[0] !== '2026-11-18') throw new Error(`7 Tage nur Mo–Fr beginnen am ${work[0]} statt am gewählten Mittwoch`);
      });
      await ctx.step('paging', async () => {
        const shown = computeRollingDates(wed, 7, every);
        const next = new Date(shown[shown.length - 1]);
        next.setDate(next.getDate() + 1);
        const after = computeRollingDates(next, 7, every).map(toDateStr);
        if (after[0] !== '2026-11-25' || after.length !== 7) throw new Error(`„Weiter“ zeigt ${after.join(', ')} statt ab 25.11.`);
        const back = computeRollingDatesBefore(wed, 7, every).map(toDateStr);
        if (back.length !== 7 || back[0] !== '2026-11-11' || back[6] !== '2026-11-17') throw new Error(`„Zurück“ zeigt ${back.join(', ')} statt 11.–17.11.`);
        const six = computeRollingDates(wed, 6, every).map(toDateStr);
        if (six.length !== 6 || six[0] !== '2026-11-18') throw new Error(`6 Tage: ${six.join(', ')}`);
      });
    } finally {
      saveDaysConfig(before);
    }
  },
});
