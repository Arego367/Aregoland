import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { loadDaysConfig, saveDaysConfig } from '@/app/lib/days-config';
import { computeRollingDates, computeRollingDatesBefore, toDateStr } from '@/app/lib/calendar-grid';

/**
 * 5006 (card 5 5.2, 5.71): „Woche" shows 1 to 7 days side by side. `count` —
 * 6 and 7 are kept as set, more than 7 comes back as 7 and less than 1 as 1.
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
