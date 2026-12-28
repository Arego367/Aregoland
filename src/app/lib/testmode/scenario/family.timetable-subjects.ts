import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { anchoredWeek, bringForDay, createTimetablePlan as createPlan4123, loadTimetablePlans as loadPlans4123, setTimetableLesson as setLesson4123, setTimetableSubject, setTimetableView, subjectOf, timetableView, heutigerTag as day4123, dayCells as dayCells4234 } from '@/app/lib/group-timetable';
import { eraseTimePlace, typeTimeDigits } from '@/app/lib/date-field-format';
import { circleAct as circleAct4123 } from '@/app/lib/core/circle-core';

/**
 * 3830c (card 11): the Kreis's part on this device's core (cards module,
 * 11.53). The tile's unread count (11.1) is the sum of the group rows the
 * Kreis list shows — never a hidden identity's; a „Neu" (11.51) noted for a
 * made-up place reads back first among the places and is taken away again;
 * the circle queues name only rooms that answer live, and a made-up room is
 * not live. Nothing of the person's is written: the one „Neu" it notes is
 * taken at the end.
 */
/**
 * 4123 (card 11 11.31, 11.59; 0.1.37): the timetable's Fassung 2 on the
 * core — a subject carries what to bring onto its own lessons, a plan from
 * before keeps the things on its lessons, the week switches by itself every
 * Monday, the view stays on this device and never enters the plan, a subject
 * keeps a free colour from the appointments' colour row (4316), and the
 * time field keeps every digit in its place. Test ids only: the plan lies in
 * a test group and is dropped locally at the end; nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-subjects',
  texts: {
    title: 'Stundenplan: Fächer, Wochen, Ansicht',
    steps: {
      subject: 'Was beim Fach mitmuss, steht an seinen Stunden',
      legacy: 'Ein Plan von vorher behält, was an seinen Stunden mitmuss',
      week: 'Die Wechselwoche wechselt jeden Montag von selbst',
      view: 'Die Ansicht bleibt auf diesem Gerät und reist nicht mit',
      time: 'Im Uhrzeit-Feld behält jede Ziffer ihren Platz',
      gone: 'Der Testplan ist danach wieder weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-4123';
    let planId = '';
    const plan = () => loadPlans4123(groupId).find((p) => p.id === planId) ?? null;
    try {
      await ctx.step('subject', async () => {
        const made = createPlan4123(groupId, 'Testlauf', { deviceId: 'testlauf-a' }, { alternating: true, weekAnchor: { monday: '2026-10-26', week: 'B' } });
        if (!made) throw new Error('the plan was not stored');
        planId = made.id;
        const slotId = made.slots[0]?.id;
        if (!slotId) throw new Error('the plan has no time grid');
        setLesson4123(planId, { weekday: 0, slotId, subject: 'Sport', week: 'B' });
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: 'green', bring: ['Turnbeutel'] });
        const p = plan();
        if (!p) throw new Error('the plan is gone');
        const l = p.lessons.find((x) => x.subject === 'Sport');
        if (l?.bring?.[0] !== 'Turnbeutel') throw new Error(`the lesson did not take the subject's things: ${JSON.stringify(l)}`);
        if (bringForDay(p, 0, 'B').join() !== 'Turnbeutel') throw new Error(`the day brings ${JSON.stringify(bringForDay(p, 0, 'B'))}`);
      });
      await ctx.step('legacy', async () => {
        const p = plan();
        if (!p) throw new Error('no plan');
        // 4234: the grid now carries breaks — a lesson lies only on a lesson row.
        const slotId = dayCells4234(p, 1)[1]?.slot.id;
        if (!slotId) throw new Error('the plan has no second lesson row');
        setLesson4123(planId, { weekday: 1, slotId, subject: 'Kunst', bring: ['Malkittel'], week: 'B' });
        const q = plan();
        const kunst = q ? subjectOf(q, 'Kunst') : null;
        if (!kunst?.derived || kunst.bring[0] !== 'Malkittel') throw new Error(`a lesson from before reads as ${JSON.stringify(kunst)}`);
        if (!q || bringForDay(q, 1, 'B').join() !== 'Malkittel') throw new Error('a lesson from before lost its things');
      });
      await ctx.step('week', async () => {
        const p = plan();
        if (!p) throw new Error('no plan');
        const weeks = ['2026-10-28', '2026-11-02', '2026-11-09', '2026-10-19'].map((d) => anchoredWeek(p, d)).join('');
        if (weeks !== 'BABA') throw new Error(`the weeks run ${weeks}`);
      });
      await ctx.step('view', async () => {
        if (timetableView(planId) !== 'timeline') throw new Error('a new plan does not start with the time line');
        setTimetableView(planId, 'pictures');
        if (timetableView(planId) !== 'pictures') throw new Error('the view was not kept');
        if (JSON.stringify(plan()).includes('pictures')) throw new Error('the view entered the plan');
        setTimetableView(planId, 'timeline');
      });
      await ctx.step('colour', async () => {
        // 4316: a subject takes the appointments' colour row — a free colour
        // stays as it is, anything that is no colour falls back to the name's.
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: '#3186E9', bring: ['Turnbeutel'] });
        const p = plan();
        if (!p || subjectOf(p, 'Sport')?.color !== '#3186E9') throw new Error(`a free colour reads as ${JSON.stringify(p && subjectOf(p, 'Sport'))}`);
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: '#3186e9' as `#${string}`, bring: ['Turnbeutel'] });
        const q = plan();
        if (!q || subjectOf(q, 'Sport')?.color !== 'green') throw new Error(`a colour not in the stored form reads as ${JSON.stringify(q && subjectOf(q, 'Sport'))}`);
      });
      await ctx.step('time', async () => {
        const gone = eraseTimePlace('10:35', 2, 2, true);
        if (gone.text !== '1_:35') throw new Error(`Backspace gave ${gone.text}`);
        const typed = typeTimeDigits(gone.text, gone.caret, gone.caret, '3');
        if (typed.text !== '13:35' || typed.caret !== 3) throw new Error(`typing gave ${typed.text} at ${typed.caret}`);
      });
    } finally {
      if (planId) circleAct4123('groupTimetable', { op: 'drop', id: JSON.stringify(planId), day: day4123() });
      if (planId) setTimetableView(planId, 'timeline');
    }
    await ctx.step('gone', async () => {
      if (loadPlans4123(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});
