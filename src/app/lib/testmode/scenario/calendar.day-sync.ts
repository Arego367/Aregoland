import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { mergeTaskReplicas } from '@/app/lib/tasks-sync';
import { buildCalendarResync, chunkCalendarResync } from '@/app/lib/calendar-resync';
import { callSync } from '@/app/lib/day-core';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4100c (card 5 5.32, 5.38, 5.85): what card 5 decides when its records
 * travel between the own devices and come back after a device loss runs in
 * the core's cards module (part `sync`) — two devices that ticked different
 * days of one series keep both ticks, a record a deletion note is at least as
 * young as stays out, a resync gives a stranger nothing and is cut 25 to a
 * packet, and a stamp text like `__proto__` is answered once, not asked for
 * ever. Example records only: nothing is saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.day-sync',
  texts: {
    title: 'Alltag: Abgleich zwischen den eigenen Geräten',
    steps: {
      merge: 'Zwei Geräte haken verschiedene Tage ab – beide Haken bleiben',
      deleted: 'Ein gelöschter Termin kommt nicht vom anderen Gerät zurück',
      resync: 'Nach einem Geräteverlust bekommt ein Fremder nichts, große Antworten kommen in Paketen',
      proto: 'Ein unlesbarer Zeitstempel entscheidet nichts',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const T0 = '2026-10-10T08:00:00.000Z';
    const LATER = '2026-10-20T08:00:00.000Z';
    await ctx.step('merge', async () => {
      const base = { id: 'testlauf-aufgabe', title: 'Probe', status: 'open', recurrence: 'FREQ=DAILY', createdAt: T0 };
      const a = { ...base, updatedAt: T0, completedDates: { '2026-10-19': 1 }, occStamps: { '2026-10-19': T0 } };
      const b = { ...base, updatedAt: LATER, completedDates: { '2026-10-20': 1 }, occStamps: { '2026-10-20': LATER } };
      const merged = mergeTaskReplicas(a as never, b as never) as unknown as { completedDates?: Record<string, number> };
      const days = Object.keys(merged.completedDates ?? {}).sort().join(',');
      if (days !== '2026-10-19,2026-10-20') throw new Error(`zwei Geräte, zwei Tage — übrig bleibt ${days || 'nichts'}`);
    });
    await ctx.step('deleted', async () => {
      // A note at least as young as the record keeps it out — the core answers before it reads the store.
      const rec = { id: 'testlauf-termin', title: 'Probe', date: '2026-10-25', startTime: '10:00', duration: '1h', updatedAt: T0 };
      const { ret } = callSync<boolean>(true, 'save', { pot: 'cal_event', rec, tomb: Date.parse(T0) });
      if (ret !== false) throw new Error('ein gelöschter Termin kommt vom anderen Gerät zurück');
    });
    await ctx.step('resync', async () => {
      const packet = buildCalendarResync({ peerId: 'testlauf-fremd', myDeviceId: 'testlauf-ich', myName: 'Testlauf' as never });
      if (packet.invites.length || packet.own.length) throw new Error(`ein Fremder bekäme ${packet.invites.length + packet.own.length} Termin(e)`);
      const many = { invites: Array.from({ length: 26 }, (_, i) => ({ _t: 'calendar_invite', eventId: `testlauf-${i}` })), own: [] };
      const cut = chunkCalendarResync(many as never);
      if (cut.length !== 2 || cut[0].invites.length !== 25) throw new Error(`26 Termine werden in ${cut.length} Paket(e) geschnitten`);
    });
    await ctx.step('proto', async () => {
      const t = { id: 'testlauf-aufgabe', title: 'Probe', status: 'open', updatedAt: '__proto__' };
      const merged = mergeTaskReplicas(t as never, { ...t, title: 'Neu' } as never) as unknown as { title?: string };
      if (merged.title !== 'Probe') throw new Error(`ein unlesbarer Zeitstempel entscheidet: ${merged.title}`);
    });
  },
});
