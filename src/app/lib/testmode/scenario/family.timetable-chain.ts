import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { createTimetablePlan as createPlan4123, loadTimetablePlans as loadPlans4123, setTimetableLesson as setLesson4123, setTimetableSubject, heutigerTag as day4123, chainSuggestion as chain4234, dayCells as dayCells4234, freeOn as freeOn4234, layChain as layChain4234, lessonAt as lessonAt4234, setTimetableFreeDay as freeDay4234, setTimetableHolidays as holidays4234, setTimetableLink as link4234, setTimetableSchoolDay as schoolDay4234, setTimetableSick as sick4234, setTimetableSlots as slots4234, sickOn as sickOn4234, subjectOf as subjectOf4234 } from '@/app/lib/group-timetable';
import { circleAct as circleAct4123 } from '@/app/lib/core/circle-core';

/**
 * 4234 (card 11 11.31, 11.59): the timetable's Fassung 3 — the times as a
 * chain (a new plan starts on the suggestion from 08:00, every row starts
 * where the one before ends, the head travels with the plan), a double lesson
 * split on one day is two lessons that day, public holidays computed on the
 * device with „Doch Schule", own free days, „Heute krank", links at the plan
 * and at a subject. Test ids only: the plan lies in a test group and is
 * dropped locally at the end; nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-chain',
  texts: {
    title: 'Stundenplan: Zeiten, freie Tage, Links',
    steps: {
      chain: 'Ein neuer Plan beginnt mit dem Vorschlag ab 8:00, jede Zeile schließt an die vorige an',
      split: 'Eine an einem Tag getrennte Doppelstunde sind dort zwei Stunden',
      free: 'Feiertage kommen von selbst, „Doch Schule“ und eigene Ferien gelten',
      sick: '„Heute krank“ bleibt stehen, „Doch zur Schule“ nimmt es zurück',
      links: 'Links am Plan und am Fach bleiben, eine Skript-Adresse nicht',
      gone: 'Der Testplan ist danach wieder weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-4234';
    let planId = '';
    const plan = () => loadPlans4123(groupId).find((p) => p.id === planId) ?? null;
    try {
      await ctx.step('chain', async () => {
        const v = chain4234();
        const rows = v.rows.map((r, i) => (i === 3 ? { ...r, kind: 'double' as const } : r));
        const made = createPlan4123(groupId, 'Testlauf', { deviceId: 'testlauf-a' }, { slots: layChain4234(v.head, rows), chain: v.head });
        if (!made) throw new Error('the plan was not stored');
        planId = made.id;
        if (made.chainStart !== '08:00' || made.lessonMinutes !== 45) throw new Error(`the head is ${made.chainStart} / ${made.lessonMinutes}`);
        const ends = made.slots.map((x) => `${x.from}-${x.to}`).join(' ');
        if (ends !== '08:00-08:45 08:45-09:30 09:30-09:50 09:50-11:20 11:20-12:05 12:05-12:25 12:25-13:10 13:10-13:55') throw new Error(`the chain runs ${ends}`);
        const later = slots4234(planId, layChain4234({ start: '08:10', lessonMinutes: 45 }, rows), { start: '08:10', lessonMinutes: 45 });
        if (later?.slots[7]?.to !== '14:05') throw new Error(`a later start did not move every row: ${later?.slots[7]?.to}`);
      });
      await ctx.step('split', async () => {
        const p = plan();
        const double = p?.slots.find((x) => x.kind === 'double');
        if (!p || !double) throw new Error('no double lesson');
        const v = { start: '08:10', lessonMinutes: 45 };
        const rows = p.slots.map((x) => ({ id: x.id, kind: x.kind ?? 'lesson', minutes: x.minutes, label: '', splitDays: x.id === double.id ? [0] : undefined }));
        slots4234(planId, layChain4234(v, rows), v);
        const q = plan()!;
        const monday = dayCells4234(q, 0).filter((c) => c.slot.id === double.id);
        const tuesday = dayCells4234(q, 1).filter((c) => c.slot.id === double.id);
        if (monday.length !== 2 || tuesday.length !== 1) throw new Error(`Monday has ${monday.length}, Tuesday ${tuesday.length} cells`);
        setLesson4123(planId, { weekday: 0, slotId: double.id, subject: 'Mathe' });
        setLesson4123(planId, { weekday: 0, slotId: double.id, part: 2, subject: 'Kunst' });
        const r = plan()!;
        if (lessonAt4234(r, 0, double.id, 'A')?.subject !== 'Mathe' || lessonAt4234(r, 0, double.id, 'A', 2)?.subject !== 'Kunst') throw new Error('the two halves are not two lessons');
      });
      await ctx.step('free', async () => {
        holidays4234(planId, 'NI');
        const p = plan()!;
        // Ascension: Good Friday 2027 lies in NI's Easter school holidays (5185).
        const f = freeOn4234(p, '2027-05-06');
        if (!f || !('publicHoliday' in f) || f.publicHoliday.key !== 'Ascension') throw new Error(`Ascension reads as ${JSON.stringify(f)}`);
        schoolDay4234(planId, '2027-05-06', true);
        if (freeOn4234(plan()!, '2027-05-06')) throw new Error('„Doch Schule" left the day free');
        freeDay4234(planId, { id: 'fd-testlauf', kind: 'holidays', name: 'Osterferien', from: '2027-03-29', to: '2027-04-09' });
        const own = freeOn4234(plan()!, '2027-04-01');
        if (!own || !('own' in own) || own.own.name !== 'Osterferien') throw new Error(`the own holidays read as ${JSON.stringify(own)}`);
      });
      await ctx.step('sick', async () => {
        const day = day4123();
        sick4234(planId, day, true);
        if (!sickOn4234(plan()!, day)) throw new Error('„Heute krank" was not kept');
        sick4234(planId, day, false);
        if (sickOn4234(plan()!, day)) throw new Error('„Doch zur Schule" did not end it');
      });
      await ctx.step('links', async () => {
        link4234(planId, { id: 'lk-testlauf', name: 'Wochenplan', url: 'https://schule.example/wochenplan' });
        if (link4234(planId, { id: 'lk-böse', name: 'x', url: 'javascript:alert(1)' })) throw new Error('a script address became a link');
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Mathe', links: [{ id: 'sl-testlauf', name: 'Lernplattform', url: 'https://lern.example' }] });
        const p = plan()!;
        if (p.links?.length !== 1 || subjectOf4234(p, 'Mathe')?.links[0]?.name !== 'Lernplattform') throw new Error('the links were not kept');
      });
    } finally {
      if (planId) circleAct4123('groupTimetable', { op: 'drop', id: JSON.stringify(planId), day: day4123() });
    }
    await ctx.step('gone', async () => {
      if (loadPlans4123(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});
