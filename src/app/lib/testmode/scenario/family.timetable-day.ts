import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { dayCells as dayCells5182, defaultTimetableDay, nextSchoolDay, schoolDayFrom, createTimetablePlan, heutigerTag, loadTimetablePlans, setTimetableLesson, type TimetablePlan } from '@/app/lib/group-timetable';
import { circleAct } from '@/app/lib/core/circle-core';

/**
 * 5182 (card 11 11.31): which day the group timetable shows. The area opens on
 * today, at the weekend on the coming Monday; after today's last lesson it
 * still shows today (6049 — the clock never moves the day). ‹ › page over school
 * days only (Saturday and Sunday skipped), a picked weekend day shows the
 * Monday after. Fixed dates (Wed 28.10.2026 …), a plan in a test group,
 * dropped locally at the end; nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-day',
  texts: {
    title: 'Welcher Tag im Stundenplan steht',
    steps: {
      default: 'Während der Stunde steht heute da',
      after: 'Nach der letzten Stunde steht weiter heute da, auch freitags und am späten Abend',
      weekend: 'Am Wochenende steht der Montag da',
      paging: 'Blättern überspringt Samstag und Sonntag',
      words: 'Die Texte der Tagesleiste sind da',
      gone: 'Der Testplan ist danach wieder weg',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-tag';
    let plan: TimetablePlan | null = null;
    try {
      await ctx.step('default', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        const slotId = plan?.slots.find((x) => !x.isBreak)?.id;
        if (!plan || !slotId) throw new Error('the plan or its time grid was not stored');
        setTimetableLesson(plan.id, { weekday: 2, slotId, subject: 'Sport' });
        plan = setTimetableLesson(plan.id, { weekday: 4, slotId, subject: 'Mathe' });
        if (!plan) throw new Error('the lessons were not stored');
        if (!dayCells5182(plan, 2).find((c) => c.slot.id === slotId)?.to) throw new Error('the lesson has no end time');
        const d = defaultTimetableDay('2026-10-28');
        if (d !== '2026-10-28') throw new Error(`during the lesson the area opens on ${d}, not today`);
      });
      await ctx.step('after', async () => {
        // 6049: past the end of the last lesson — Wednesday, Friday, late
        // evening — the area keeps today; nothing advances by the clock.
        for (const day of ['2026-10-28', '2026-10-29', '2026-10-30']) {
          const d = defaultTimetableDay(day);
          if (d !== day) throw new Error(`after the last lesson the area opens on ${d}, not today (${day})`);
        }
      });
      await ctx.step('weekend', async () => {
        for (const sat of ['2026-10-31', '2026-11-01']) {
          const d = defaultTimetableDay(sat);
          if (d !== '2026-11-02') throw new Error(`at the weekend (${sat}) the area opens on ${d}, not Monday`);
        }
      });
      await ctx.step('paging', async () => {
        const pairs: [string, string][] = [
          [nextSchoolDay('2026-10-28', 1), '2026-10-29'],
          [nextSchoolDay('2026-10-30', 1), '2026-11-02'],
          [nextSchoolDay('2026-11-02', -1), '2026-10-30'],
          [schoolDayFrom('2026-10-31'), '2026-11-02'],
          [schoolDayFrom('2026-10-28'), '2026-10-28'],
        ];
        for (const [got, want] of pairs) if (got !== want) throw new Error(`paging gave ${got}, not ${want}`);
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetablePrevDay', 'kreis.timetableNextDay', 'calendar.todayJump', 'calendar.pickDateFor']) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});
