import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadCalendarEvents } from '@/app/lib/calendar-events-store';
import { loadInvitations } from '@/app/lib/calendar-invitations';
import { stampUpdatedAt } from '@/app/lib/calendar-sync';
import { definePot, potTravels, snapshotPots } from '@/app/lib/sync-engine';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4098 (card 5 5.32, 5.81): the calendar on the own devices — the seven
 * calendar pots are registered here and travel (not held back by the Nest
 * choice „Bleibt nur auf diesem Gerät"); what the device sync offers the own
 * devices is what is stored here — the appointments, and the received
 * invitations read through the core's cards module (part `invitations`); a
 * change carries its stamp, the anchor of last write wins. The other half (a
 * sibling takes it) needs a second device of this account; the test world has
 * none. Reads only, nothing of the person's is written.
 */
export default scenarioOf({
  id: 'calendar.own-devices',
  texts: {
    title: 'Alltag: Kalender auf den eigenen Geräten',
    steps: {
      pots: 'Die sieben Kalender-Töpfe reisen zu den eigenen Geräten',
      state: 'Angeboten wird, was hier gespeichert ist',
      stamp: 'Jede Änderung trägt ihren Zeitstempel',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('pots', async () => {
      const names = ['cal_event', 'cal_block', 'cal_block_type', 'cal_birthday', 'cal_layer', 'cal_label', 'cal_invitation'];
      const held = names.filter((n) => !potTravels(definePot(n)));
      if (held.length) throw new Error(`bleibt auf diesem Gerät: ${held.join(', ')}`);
    });
    await ctx.step('state', async () => {
      const snap = snapshotPots();
      const offered = (pot: string) => new Set(snap.get(pot)?.keys() ?? []);
      const events = offered('cal_event');
      const missingEvents = loadCalendarEvents().map((e) => e.id).filter((id) => id && !events.has(id));
      if (missingEvents.length) throw new Error(`${missingEvents.length} Termin(e) nicht angeboten`);
      const invitations = offered('cal_invitation');
      const stored = loadInvitations().map((i) => i.eventId);
      if (stored.some((id) => !invitations.has(id)) || invitations.size !== new Set(stored).size) {
        throw new Error(`angebotene Einladungen (${invitations.size}) ≠ gespeicherte (${stored.length})`);
      }
    });
    await ctx.step('stamp', async () => {
      const before = Date.now();
      const stamped = stampUpdatedAt<{ updatedAt?: string }>({});
      const at = Date.parse(stamped.updatedAt ?? '');
      if (!Number.isFinite(at) || at < before - 1000) throw new Error('eine Änderung trägt keinen frischen Zeitstempel');
    });
  },
});
