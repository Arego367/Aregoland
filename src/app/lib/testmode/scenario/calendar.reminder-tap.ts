import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6176i (cards 4 4.69, 5 5.7; Regel 201): tapping a reminder opens exactly what
 * it is about. `ids` reads the core's reminder ids (task, task reminder,
 * birthday, time block, cancelled lesson, appointment) into their exact target;
 * `kept` carries each target through the shell's string road and back, so no
 * field is dropped on the way to the screen.
 */
export default scenarioOf({
  id: 'calendar.reminder-tap',
  texts: {
    title: 'Tippen auf die Erinnerung öffnet ihr Ziel',
    steps: {
      ids: 'Jede Erinnerungs-Art führt auf ihr genaues Ziel',
      kept: 'Das Ziel kommt über die Shell vollständig zurück',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { targetFromReminderId, encodeNotificationTarget } = await import('@/app/lib/notification-target');
    const { decodeNotificationTarget } = await import('@/app/lib/notification-tap');
    const cases: Array<[string, Record<string, string>]> = [
      ['task:p6176-t1:2026-12-10', { screen: 'calendar', date: '2026-12-10', taskId: 'p6176-t1' }],
      ['task-rem:p6176-t2:2026-12-11:r0', { screen: 'calendar', date: '2026-12-11', taskId: 'p6176-t2' }],
      ['task-rem:p6176-t3:2026-12-12:due', { screen: 'calendar', date: '2026-12-12', taskId: 'p6176-t3' }],
      ['birthday:p6176-b1:2026:r0', { screen: 'calendar', birthdayId: 'p6176-b1' }],
      ['block:p6176-k1:2026-12-13:r1', { screen: 'calendar', date: '2026-12-13', blockId: 'p6176-k1' }],
      ['cancel:p6176-l1', { screen: 'calendar', lessonId: 'p6176-l1' }],
      ['p6176-e1:2026-12-14:r0', { screen: 'calendar', eventId: 'p6176-e1', date: '2026-12-14' }],
    ];
    const same = (a: unknown, b: Record<string, string>) => {
      const o = (a ?? {}) as Record<string, unknown>;
      return Object.keys(b).length === Object.keys(o).length && Object.entries(b).every(([k, v]) => o[k] === v);
    };
    await ctx.step('ids', async () => {
      for (const [id, want] of cases) {
        const got = targetFromReminderId(id);
        if (!same(got, want)) throw new Error(`die Erinnerung „${id}" führt auf ${JSON.stringify(got)} statt ${JSON.stringify(want)}`);
      }
      ctx.figures?.({ kinds: cases.length });
    });
    await ctx.step('kept', async () => {
      for (const [id, want] of cases) {
        const back = decodeNotificationTarget(encodeNotificationTarget(targetFromReminderId(id)));
        if (!same(back, want)) throw new Error(`das Ziel von „${id}" kommt als ${JSON.stringify(back)} zurück`);
      }
    });
  },
});
