import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { createTimetablePlan as createPlan4123, loadTimetablePlans as loadPlans4123, setTimetableLesson as setLesson4123, setTimetableSubject, heutigerTag as day4123, type TimetablePlan, createTimetableFromDraft as fromDraft4938, timetableCopyDraft as copyDraft4938, chainSuggestion as chain4234, freeOn as freeOn4234, layChain as layChain4234, setTimetableFreeDay as freeDay4234, setTimetableHolidays as holidays4234, setTimetableLink as link4234, subjectOf as subjectOf4234 } from '@/app/lib/group-timetable';
import { circleAct as circleAct4123 } from '@/app/lib/core/circle-core';

/**
 * 4938 (card 11 11.31): „Duplizieren" — a copy into the same group is named
 * „{name} (Kopie)" and takes along subjects, the times, the lessons, free days,
 * holidays and links; a copy into another group keeps the name and lies only
 * there. Test ids only: the plans lie in test groups no device knows and are
 * dropped locally at the end; nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-copy',
  texts: {
    title: 'Stundenplan duplizieren',
    steps: {
      same: 'Eine Kopie in dieselbe Gruppe heißt „(Kopie)“ und nimmt Fächer, Zeiten, Stunden, freie Tage und Links mit',
      elsewhere: 'Eine Kopie in eine andere Gruppe behält den Namen und liegt nur dort',
      gone: 'Die Testpläne sind danach wieder weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-4938';
    const otherId = 'testlauf-stundenplan-4938-b';
    const made: string[] = [];
    const lessonsOf = (p: TimetablePlan) => p.lessons.filter((l) => !l.removed).map((l) => `${l.weekday}:${l.slotId}:${l.subject}`).sort().join(' ');
    try {
      let source: TimetablePlan | null = null;
      await ctx.step('same', async () => {
        const v = chain4234();
        const a = createPlan4123(groupId, 'Testlauf', { deviceId: 'testlauf-a' }, { slots: layChain4234(v.head, v.rows), chain: v.head });
        if (!a) throw new Error('the plan was not stored');
        made.push(a.id);
        setTimetableSubject(a.id, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: 'green', bring: ['Turnbeutel'] });
        setLesson4123(a.id, { weekday: 0, slotId: a.slots[0].id, subject: 'Sport', room: 'Halle' });
        setLesson4123(a.id, { weekday: 2, slotId: a.slots[1].id, subject: 'Sport' });
        holidays4234(a.id, 'NI');
        freeDay4234(a.id, { id: 'fd-testlauf', kind: 'holidays', name: 'Osterferien', from: '2027-03-29', to: '2027-04-09' });
        link4234(a.id, { id: 'lk-testlauf', name: 'Wochenplan', url: 'https://schule.example/wochenplan' });
        source = loadPlans4123(groupId).find((p) => p.id === a.id) ?? null;
        if (!source) throw new Error('the source plan is gone');
        const draft = copyDraft4938(source, groupId, `${source.name} (Kopie)`, 'testlauf-a');
        const copy = fromDraft4938(draft, draft.name, { deviceId: 'testlauf-a' });
        if (!copy) throw new Error('the copy was not stored');
        made.push(copy.id);
        if (copy.id === source.id || copy.groupId !== groupId || copy.name !== 'Testlauf (Kopie)') throw new Error(`the copy is ${copy.groupId} / ${copy.name}`);
        if (lessonsOf(copy) !== lessonsOf(source)) throw new Error(`the lessons are ${lessonsOf(copy)}`);
        if (copy.lessons.find((l) => l.weekday === 0)?.room !== 'Halle') throw new Error('the room did not come along');
        if (subjectOf4234(copy, 'Sport')?.bring.join() !== 'Turnbeutel') throw new Error('the subject did not come along');
        if (copy.chainStart !== source.chainStart || copy.slots.filter((s) => !s.removed).length !== source.slots.filter((s) => !s.removed).length) throw new Error('the times did not come along');
        const f = freeOn4234(copy, '2027-04-01');
        if (!f || !('own' in f) || copy.holidayState !== 'NI' || copy.links?.[0]?.url !== 'https://schule.example/wochenplan') throw new Error('free days, holidays or links did not come along');
      });
      await ctx.step('elsewhere', async () => {
        if (!source) throw new Error('no source plan');
        const draft = copyDraft4938(source, otherId, source.name, 'testlauf-b');
        const copy = fromDraft4938(draft, draft.name, { deviceId: 'testlauf-b' });
        if (!copy) throw new Error('the copy was not stored');
        made.push(copy.id);
        if (copy.groupId !== otherId || copy.name !== 'Testlauf' || copy.createdBy !== 'testlauf-b') throw new Error(`the copy is ${copy.groupId} / ${copy.name} / ${copy.createdBy}`);
        if (lessonsOf(copy) !== lessonsOf(source)) throw new Error('the lessons did not come along');
        if (loadPlans4123(groupId).length !== 2 || loadPlans4123(otherId).length !== 1) throw new Error('the copy is not only in the other group');
      });
    } finally {
      for (const id of made) circleAct4123('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: day4123() });
    }
    await ctx.step('gone', async () => {
      if (loadPlans4123(groupId).length !== 0 || loadPlans4123(otherId).length !== 0) throw new Error('a test plan is still stored');
    });
  },
});
