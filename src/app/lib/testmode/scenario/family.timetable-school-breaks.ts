import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { setTimetableEditors as setEditors5017, timetableMonth as timetableMonth5184, setTimetableSchoolBreak as schoolBreak5185, createTimetablePlan, heutigerTag, loadTimetablePlans, createTimetableFromDraft as fromDraft4938, timetableCopyDraft as copyDraft4938, freeOn as freeOn4234, setTimetableHolidays as holidays4234 } from '@/app/lib/group-timetable';
import { schoolBreaks as schoolBreaks5185 } from '@/app/data/german-school-holidays';
import { circleAct } from '@/app/lib/core/circle-core';

/**
 * 5185 (card 11 11.31): school holidays of the state, shipped with the app —
 * one choice brings public holidays and school holidays; a day of the state's
 * school holidays is free and stands in the month; „Doch Schule" holds for the
 * whole span and leaves a public holiday inside it free; a member's
 * „Doch Schule" is taken; a copy brings it along; „Keine" switches both off.
 * A plan in a test group, dropped locally at the end; nothing is fetched,
 * nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-school-breaks',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-5185';
    const made: string[] = [];
    const mine = () => loadTimetablePlans(groupId).find((p) => p.id === made[0]) ?? null;
    try {
      await ctx.step('data', async () => {
        for (const st of ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH']) {
          const list = schoolBreaks5185(st);
          if (!list.some((b) => b.key === 'Summer' && b.from.startsWith('2027'))) throw new Error(`${st} has no summer holidays 2027`);
          for (let i = 1; i < list.length; i++) if (list[i].from <= list[i - 1].to) throw new Error(`${st}: ${list[i].from} overlaps the span before`);
        }
        if (schoolBreaks5185('XX').length !== 0) throw new Error('an unknown state has school holidays');
      });
      await ctx.step('free', async () => {
        const plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        made.push(plan.id);
        holidays4234(plan.id, 'NI');
        const p = mine()!;
        const f = freeOn4234(p, '2027-03-23');
        if (!f || !('schoolBreak' in f) || f.schoolBreak.key !== 'Easter' || f.schoolBreak.from !== '2027-03-22') throw new Error(`a day of the Easter holidays reads as ${JSON.stringify(f)}`);
        const good = freeOn4234(p, '2027-03-26');
        if (!good || !('publicHoliday' in good)) throw new Error('Good Friday inside the holidays lost its name');
        const { days, entries } = timetableMonth5184(p, '2027-03');
        if (!days.find((d) => d.date === '2027-03-23')?.free) throw new Error('the holiday day is not green in the month');
        if (!entries.some((e) => 'schoolBreak' in e && e.schoolBreak.key === 'Easter')) throw new Error('the Easter holidays are no row of the month');
        if (!timetableMonth5184(p, '2027-04').entries.some((e) => 'schoolBreak' in e && e.schoolBreak.to === '2027-04-03')) throw new Error('a span reaching into April is no row there');
      });
      await ctx.step('school', async () => {
        schoolBreak5185(made[0], '2027-03-22', true);
        const p = mine()!;
        if (freeOn4234(p, '2027-03-23') || freeOn4234(p, '2027-04-02')) throw new Error('„Doch Schule" left the span free');
        const good = freeOn4234(p, '2027-03-26');
        if (!good || !('publicHoliday' in good)) throw new Error('„Doch Schule" on the span took the public holiday');
        if (timetableMonth5184(p, '2027-03').entries.some((e) => 'schoolBreak' in e)) throw new Error('a span on „Doch Schule" still stands in the month');
        if (!freeOn4234(p, '2026-12-28')) throw new Error('„Doch Schule" reached another span');
      });
      await ctx.step('merge', async () => {
        const open = setEditors5017(made[0], 'all', []);
        if (!open) throw new Error('the plan was not opened to every member');
        const theirs = { ...open, schoolBreaks: [...(open.schoolBreaks ?? []), { from: '2026-12-23', school: true, updatedAt: new Date().toISOString() }] };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs), sender: 'testlauf-b' });
        if (freeOn4234(mine()!, '2026-12-28')) throw new Error('a member\'s „Doch Schule" was not taken');
      });
      await ctx.step('copy', async () => {
        const source = mine()!;
        const draft = copyDraft4938(source, groupId, `${source.name} (Kopie)`, 'testlauf-a');
        const copy = fromDraft4938(draft, draft.name, { deviceId: 'testlauf-a' });
        if (!copy) throw new Error('the copy was not stored');
        made.push(copy.id);
        if (freeOn4234(copy, '2027-03-23') || !freeOn4234(copy, '2027-07-20')) throw new Error('the copy did not bring the school holidays with their „Doch Schule"');
      });
      await ctx.step('off', async () => {
        holidays4234(made[0], '');
        const p = mine()!;
        if (freeOn4234(p, '2027-07-20') || freeOn4234(p, '2027-05-06')) throw new Error('„Keine" left a day of the state free');
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetableHolidaysSchoolAuto', 'kreis.timetableSchoolBreaksHint', 'kreis.timetableFreeKindSchoolBreak', 'kreis.schoolBreakAutumn', 'kreis.schoolBreakChristmas', 'kreis.schoolBreakWinter', 'kreis.schoolBreakSpring', 'kreis.schoolBreakEaster', 'kreis.schoolBreakWhitsun', 'kreis.schoolBreakSummer']) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      for (const id of made) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plans are still stored');
    });
  },
});
