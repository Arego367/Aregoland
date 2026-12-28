import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6912 (card 0 0.48): the contact and calendar lists keep what the full key
 * store refuses (full-store-lists-check.ts). Two entries per list, made while
 * every write is refused, stand at once and are stored once there is room:
 * `contacts` — requests, recommendations, own notes; `groups` — the settings
 * of a group (4.8); `calendar` — invitations
 * and proposals; `timetable` — lessons. `anchor` — a guardian the store
 * refused counts for nothing, and taken back he does not count later;
 * `guardian` — what a guardian shares goes in unasked only for a child, on his
 * own line and with a stored anchor (4.105).
 * Made-up people and entries, nothing is sent, all of it goes again.
 */
export default scenarioOf({
  id: 'connection.full-store-lists',
  texts: {
    title: 'Kontakte und Kalender – voller Speicher',
    steps: {
      contacts: 'Anfragen, Empfehlungen und Notizen bleiben',
      groups: 'Einstellungen einer Gruppe bleiben',
      calendar: 'Einladungen und Vorschläge bleiben',
      timetable: 'Stundenplan-Einträge bleiben',
      anchor: 'Ein zurückgenommener Verwalter gilt nicht',
      guardian: 'Ohne Frage nur vom echten Verwalter',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/full-store-lists-check');
    await ctx.step('contacts', async () => check.contactsKept());
    await ctx.step('groups', async () => check.groupsKept());
    await ctx.step('calendar', async () => check.calendarKept());
    await ctx.step('timetable', async () => check.timetableKept());
    await ctx.step('anchor', async () => check.anchorStaysShut());
    await ctx.step('guardian', async () => check.guardianPassNeedsProof());
  },
});
