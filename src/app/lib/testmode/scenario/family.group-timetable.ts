import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { setTimetableEditors as setEditors5017, applySyncedTimetablePlan, createTimetablePlan, heutigerTag, loadTimetablePlans, packedToday, setPacked, setTimetableLesson, type TimetablePlan } from '@/app/lib/group-timetable';
import { circleAct } from '@/app/lib/core/circle-core';

/**
 * 4071 (card 11 11.31, 11.59): the timetables per group run in the core — a
 * plan with a lesson and what to bring, the merge per grid row where an OLDER
 * row from elsewhere never beats the newer one stored here (the regression of
 * 4071e), a removal from a member who did not create the plan not taken, and
 * this device's ticks for the day. Test ids only: the plan lies in a test
 * group, is dropped locally with its ticks at the end, and nothing leaves the
 * device (no fan-out, no mirror to own devices).
 */
export default scenarioOf({
  id: 'family.group-timetable',
  texts: {
    title: 'Stundenplan in Gruppen',
    steps: {
      plan: 'Ein Plan mit einer Stunde und was mitzunehmen ist wird gespeichert',
      merge: 'Eine ältere Rasterzeile von woanders überschreibt die neuere hier nicht',
      removal: 'Ein Mitglied, das den Plan nicht angelegt hat, kann ihn nicht löschen',
      rights: 'Nur wer den Plan ändern darf, ändert ihn — ein angehaktes Mitglied schon',
      ticks: 'Abgehakte Sachen bleiben für heute stehen',
      gone: 'Der Testplan und seine Häkchen sind danach wieder weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan';
    const later = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
    let plan: TimetablePlan | null = null;
    try {
      await ctx.step('plan', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        const slotId = plan.slots[0]?.id;
        if (!slotId) throw new Error('the plan has no time grid');
        plan = setTimetableLesson(plan.id, { weekday: 0, slotId, subject: 'Sport', bring: ['Turnbeutel'] });
        const lesson = loadTimetablePlans(groupId).find((p) => p.id === plan?.id)?.lessons.find((l) => l.subject === 'Sport');
        if (!lesson || lesson.bring?.[0] !== 'Turnbeutel') throw new Error(`the lesson reads as ${JSON.stringify(lesson)}`);
      });
      await ctx.step('merge', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const row = mine.slots[0];
        const older = { ...mine, slots: [{ ...row, label: 'Älter', updatedAt: later(row.updatedAt, -60_000) }] };
        applySyncedTimetablePlan(older);
        const kept = loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.slots.find((x) => x.id === row.id);
        if (kept?.label === 'Älter') throw new Error('an older grid row beat the newer one stored here');
        const newer = { ...mine, slots: [{ ...row, label: 'Neuer', updatedAt: later(row.updatedAt, 1_000) }] };
        applySyncedTimetablePlan(newer);
        const taken = loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.slots.find((x) => x.id === row.id);
        if (taken?.label !== 'Neuer') throw new Error(`a newer grid row was not taken: ${JSON.stringify(taken)}`);
      });
      await ctx.step('removal', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const removed = { ...mine, deleted: true, deletedAt: new Date().toISOString() };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(removed), sender: 'testlauf-b' });
        if (!loadTimetablePlans(groupId).some((p) => p.id === mine.id)) throw new Error('a member who did not create the plan removed it');
      });
      await ctx.step('rights', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const theirs = () => ({ ...(loadTimetablePlans(groupId).find((p) => p.id === mine.id) ?? mine), name: 'Fremd', nameUpdatedAt: new Date().toISOString() });
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs()), sender: 'testlauf-b' });
        if (loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.name === 'Fremd') throw new Error('a member who may not change the plan changed it');
        const open = setEditors5017(mine.id, 'chosen', ['testlauf-b']);
        if (!open || open.editMode !== 'chosen' || open.editors?.[0] !== 'testlauf-b') throw new Error(`the plan's editors read as ${JSON.stringify(open?.editors)}`);
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs()), sender: 'testlauf-b' });
        if (loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.name !== 'Fremd') throw new Error('a ticked member\'s change was not taken');
      });
      await ctx.step('ticks', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        setPacked(mine.id, 'Turnbeutel', true);
        if (!packedToday(mine.id).includes('Turnbeutel')) throw new Error('the tick was not kept for today');
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
      const id = (plan as TimetablePlan | null)?.id;
      if (id && packedToday(id).length !== 0) throw new Error('the test plan\'s ticks are still stored');
    });
  },
});
