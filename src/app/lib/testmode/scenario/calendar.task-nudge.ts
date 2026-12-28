import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { askDay } from '@/app/lib/day-core';
import { reminderZoneTable } from '@/app/lib/local-zone';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4021 (card 5 5.36, 5.76): a task's daily nudge is planned by the core's
 * cards module — an open task once a day at 11:00 on this device's clock,
 * nothing before a snooze ends, nothing for a shared task without me and
 * nothing with the switch off. The plan is only asked, never written: the
 * person's reminders stay as they are.
 */
export default scenarioOf({
  id: 'calendar.task-nudge',
  texts: {
    title: 'Anstupser für Aufgaben',
    steps: {
      daily: 'Eine offene Aufgabe stupst einmal am Tag um 11 Uhr an',
      snooze: 'Vor dem Ende einer Verschiebung kommt kein Anstupser',
      stranger: 'Eine fremde Aufgabe ohne mich stupst nicht an',
      off: 'Ausgeschaltet kommt kein Anstupser',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const me = 'testlauf-ich';
    const task = (over: Record<string, unknown> = {}) => ({ id: `testlauf-anstupser-${newNonce()}`, title: 'Testaufgabe', status: 'open', priority: 5, createdAt: new Date().toISOString(), ...over });
    const nudges = (t: Record<string, unknown>, on = true, parses: Record<string, number> = {}) =>
      askDay<{ put: Array<{ eventId: string; fireAt: number }> }>('reminders', 'planNudge', { task: t, on, me, own: [me], parses, zone: reminderZoneTable(Date.now()) }).put;
    await ctx.step('daily', async () => {
      const got = nudges(task());
      if (got.length < 6 || got.length > 7) throw new Error(`${got.length} Anstupser statt 6–7`);
      for (const n of got) {
        const d = new Date(n.fireAt);
        if (n.fireAt <= Date.now() || d.getHours() !== 11 || d.getMinutes() !== 0) throw new Error(`Anstupser zur falschen Zeit: ${d.toString()}`);
      }
      if (new Set(got.map((n) => new Date(n.fireAt).toDateString())).size !== got.length) throw new Error('zwei Anstupser an einem Tag');
    });
    await ctx.step('snooze', async () => {
      const until = new Date();
      until.setDate(until.getDate() + 3);
      until.setHours(12, 0, 0, 0);
      const stamp = until.toISOString();
      const got = nudges(task({ snoozedUntil: stamp }), true, { [stamp]: until.getTime() });
      if (got.some((n) => n.fireAt < until.getTime())) throw new Error('ein Anstupser vor dem Ende der Verschiebung');
    });
    await ctx.step('stranger', async () => {
      const got = nudges(task({ invitedMembers: [{ deviceId: 'testlauf-fremd', name: 'F', status: 'open' }] }));
      if (got.length) throw new Error(`${got.length} Anstupser für eine Aufgabe ohne mich`);
    });
    await ctx.step('off', async () => {
      const got = nudges(task(), false);
      if (got.length) throw new Error(`${got.length} Anstupser bei ausgeschaltetem Schalter`);
    });
  },
});
