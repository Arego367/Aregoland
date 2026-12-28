import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { calendarInviteDigest, heldCalendarInvite, holdCalendarInviteForGuardian, withdrawHeldCalendarInvite } from '@/app/lib/calendar-guardian-hold';
import { calendarInviteWhen } from '@/app/lib/calendar-invite-when';

/**
 * 4175i (card 4 4.81, card 11 11.5, card 0 0.1.88): an appointment invitation
 * to a child under 12 that is not from its guardian waits for his yes. What the
 * guardian's yes is bound to (the digest over the shown facts — any change asks
 * again), a past appointment that asks nothing, a withdrawal over a line that
 * is not the organizer's that clears nothing, and the card's „when" line. Only
 * asked: nothing is held, nothing goes to a guardian.
 */
export default scenarioOf({
  id: 'family.child-calendar-invite',
  texts: {
    title: 'Termin-Einladung für ein Kind unter 12',
    steps: {
      digest: 'Das Ja des Verwalters gilt nur für genau diesen Termin — jede Änderung fragt neu',
      past: 'Ein vergangener Termin wird nicht zum Verwalter gehalten',
      withdraw: 'Eine Rücknahme über eine fremde Leitung löscht nichts',
      when: 'Die Karte zeigt Tag, Uhrzeit von–bis oder Ganztägig',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    // The end of the „when" line is card 5's span rule in the cards module;
    // asked before it stands, the line falls back to the start alone (4263).
    await whenCards();
    const facts = {
      eventId: 'testlauf-termin', title: 'Schwimmen', date: '2026-11-07', startTime: '10:00', duration: '1h',
      address: 'Hallenbad', organizerDeviceId: 'testlauf-einlader',
    };
    await ctx.step('digest', async () => {
      const d = calendarInviteDigest(facts);
      if (!/^[0-9a-f]{64}$/.test(d) || calendarInviteDigest({ ...facts }) !== d) throw new Error('the same invitation gives another digest');
      for (const change of [{ title: 'Schwimmen (neu)' }, { startTime: '11:00' }, { address: '' }, { organizerDeviceId: 'testlauf-anderer' }]) {
        if (calendarInviteDigest({ ...facts, ...change }) === d) throw new Error(`${JSON.stringify(change)} leaves the digest — an old yes would cover it`);
      }
    });
    await ctx.step('past', async () => {
      const past = { ...facts, eventId: 'testlauf-vorbei', date: '2020-01-01' };
      if (holdCalendarInviteForGuardian({ facts: past, organizerName: 'Testlauf', record: {} })) throw new Error('a past appointment was held for the guardian');
      if (heldCalendarInvite('testlauf-vorbei')) throw new Error('a past appointment waits for the guardian');
    });
    await ctx.step('withdraw', async () => {
      if (withdrawHeldCalendarInvite('testlauf-nicht-da', 'testlauf-fremd')) throw new Error('a withdrawal cleared an invitation nobody holds');
    });
    await ctx.step('when', async () => {
      const line = calendarInviteWhen({ date: '2026-11-07', startTime: '10:00', duration: '1h' }, 'Ganztägig');
      if (!line.includes('10') || !line.includes('11') || !line.includes('·')) throw new Error(`the card reads ${line}`);
      const allDay = calendarInviteWhen({ date: '2026-11-07', duration: 'allday' }, 'Ganztägig');
      if (!allDay.endsWith('· Ganztägig')) throw new Error(`an all-day appointment reads ${allDay}`);
    });
  },
});
