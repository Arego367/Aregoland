import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { setTimetableEditors as setEditors5017, timetableMonth as timetableMonth5184, createTimetablePlan, heutigerTag, loadTimetablePlans, type TimetablePlan, freeOn as freeOn4234, setTimetableFreeDay as freeDay4234 } from '@/app/lib/group-timetable';
import { circleAct } from '@/app/lib/core/circle-core';

/**
 * 5184 (card 11 11.31): „Ferien und Termine" — a Termin with school is its
 * own kind (`event`) and leaves the day's lessons; a school-free Termin and
 * Ferien make the day free; the month sheet marks free days and Termine and
 * lists the month's entries; an edit keeps the id; a member's copy brings a
 * Termin along. A plan in a test group, dropped locally at the end; nothing
 * leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-month',
  texts: {
    title: 'Ferien und Termine im Stundenplan',
    steps: {
      kinds: 'Ein Termin mit Schule lässt die Stunden stehen, ein schulfreier Termin macht den Tag frei',
      month: 'Das Monatsblatt zeigt freie Tage und Termine und listet die Einträge des Monats',
      edit: 'Ein geänderter Eintrag behält seine Kennung, der Schalter aus lässt den Tag nicht frei',
      merge: 'Ein Termin von einem anderen Mitglied kommt an',
      words: 'Die Texte von „Ferien und Termine“ sind da',
      gone: 'Der Testplan ist danach wieder weg',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-monat';
    let plan: TimetablePlan | null = null;
    try {
      await ctx.step('kinds', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        freeDay4234(plan.id, { id: 'fd-testlauf-frei', kind: 'holiday', name: 'Pädagogischer Tag', from: '2026-11-04', to: '2026-11-04' });
        plan = freeDay4234(plan.id, { id: 'fd-testlauf-termin', kind: 'event', name: 'Weihnachtsbasar', from: '2026-11-11', to: '2026-11-11' });
        if (!plan || !plan.freeDays?.some((d) => d.kind === 'event')) throw new Error('the Termin with school was not stored');
        if (!freeOn4234(plan, '2026-11-04')) throw new Error('a school-free Termin left the day with lessons');
        if (freeOn4234(plan, '2026-11-11')) throw new Error('a Termin with school made the day free');
      });
      await ctx.step('month', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const { days, entries } = timetableMonth5184(mine, '2026-11');
        if (days.length !== 30) throw new Error(`November has ${days.length} days on the sheet`);
        const day = (d: string) => days.find((x) => x.date === d);
        if (!day('2026-11-04')?.free || day('2026-11-04')?.event) throw new Error('the school-free Termin is not a free day on the sheet');
        if (day('2026-11-11')?.free || !day('2026-11-11')?.event) throw new Error('the Termin with school is not a dot on the sheet');
        const names = entries.map((e) => ('own' in e ? e.own.name : 'publicHoliday' in e ? e.publicHoliday.key : e.schoolBreak.key));
        if (names.join('|') !== 'Pädagogischer Tag|Weihnachtsbasar') throw new Error(`the month lists ${JSON.stringify(names)}`);
        if (timetableMonth5184(mine, '2026-12').entries.length !== 0) throw new Error('December lists entries it has not');
      });
      await ctx.step('edit', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const edited = freeDay4234(mine.id, { id: 'fd-testlauf-frei', kind: 'event', name: 'Pädagogischer Tag', from: '2026-11-05', to: '2026-11-05' });
        const same = edited?.freeDays?.filter((d) => d.id === 'fd-testlauf-frei') ?? [];
        if (same.length !== 1 || same[0].kind !== 'event' || same[0].from !== '2026-11-05') throw new Error(`the edit read as ${JSON.stringify(same)}`);
        if (freeOn4234(edited!, '2026-11-05')) throw new Error('the switch turned off left the day free');
        plan = edited;
      });
      await ctx.step('merge', async () => {
        const open = setEditors5017((plan as TimetablePlan | null)?.id ?? '', 'all', []);
        if (!open) throw new Error('the plan was not opened to every member');
        const mine = open;
        const theirs = { ...mine, freeDays: [...(mine.freeDays ?? []), { id: 'fd-testlauf-b', kind: 'event', name: 'Zeugnisausgabe', from: '2026-11-20', to: '2026-11-20', updatedAt: new Date().toISOString() }] };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs), sender: 'testlauf-b' });
        const got = loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.freeDays?.find((d) => d.id === 'fd-testlauf-b');
        if (got?.kind !== 'event') throw new Error('a member\'s Termin was not taken');
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetableCardFreeDays', 'kreis.timetableFreeKindEvent', 'kreis.timetableFreeKindEventFree', 'kreis.timetableEventFree', 'kreis.timetableMonthEmpty', 'common.previousMonth', 'common.nextMonth']) {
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
