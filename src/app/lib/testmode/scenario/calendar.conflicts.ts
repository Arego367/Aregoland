import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { CalendarEvent } from '@/app/types';
import { resolvePeerName } from '@/app/lib/app-helpers';
import { findConflicts } from '@/app/lib/event-span';
import { CONFLICT_DISMISSAL_KEY, conflictTarget, dismissConflictKey, loadConflictDismissals, takenOver } from '@/app/lib/calendar-conflict-actions';
import type { ReceivedEventAlternativeProposal } from '@/app/lib/event-alternative-proposals';
import type { ShareableName } from '@/app/lib/shareable-name';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477acl (card 5 5.52): two clashing appointments. Which of them „Ablehnen"
 * and „Alternative" go to and whether each is offered; what a taken-over
 * counter-proposal makes of the appointment; a clash put away stays away.
 * Example appointments only; the stored list of clashes put away is swapped
 * and put back within one synchronous turn.
 */
export default scenarioOf({
  id: 'calendar.conflicts',
  texts: {
    title: 'Alltag: Termine zur gleichen Zeit',
    steps: {
      target: 'Ablehnen und Alternative gehen an den Termin, bei dem sie jemanden erreichen',
      'take-over': 'Ein übernommener Gegenvorschlag verschiebt die ganze Spanne, bei einer Serie nur den genannten Tag',
      'put-away': 'Ein weggelegter Konflikt kommt nicht wieder',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const me = 'AC-PRUEF-ICH';
    const ev = (id: string, more: Partial<CalendarEvent> = {}): CalendarEvent => ({
      id, title: id, date: '2020-03-11', startTime: '10:00', duration: '1h', color: 'blue', reminder: 'none', ...more,
    });
    const guest = (deviceId: string) => ({ deviceId, displayName: resolvePeerName(deviceId), status: 'pending' as const });
    const same = (what: string, got: unknown, want: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} statt ${JSON.stringify(want)}`);
    };
    await ctx.step('target', async () => {
      const own = ev('eigener');
      const fixed = ev('fester', { priority: 'fixed' });
      const invited = ev('invite-fremd', { organizerDeviceId: 'AC-PRUEF-A', priority: 'fixed' });
      const hosted = ev('gastgeber', { organizerDeviceId: me, invitees: [guest('AC-PRUEF-A')] });
      const ask = (a: CalendarEvent, b: CalendarEvent, kind: string) => {
        const r = conflictTarget({ a, b, kind }, me);
        return [r.target.id, r.decline, r.propose];
      };
      same('Einladung vor eigenem Termin', ask(invited, own, 'fixed_vs_flexible'), ['invite-fremd', true, true]);
      same('eigener mit Eingeladenen', ask(own, hosted, 'flexible_vs_flexible'), ['gastgeber', true, false]);
      same('zwei eigene, der flexible', ask(own, fixed, 'fixed_vs_flexible'), ['eigener', false, false]);
      same('zwei eigene, der spätere', ask(own, ev('zweiter'), 'flexible_vs_flexible'), ['zweiter', false, false]);
    });
    await ctx.step('take-over', async () => {
      const prop = (more: Partial<ReceivedEventAlternativeProposal>): ReceivedEventAlternativeProposal => ({
        proposalId: 'p', eventId: 'reise', fromDeviceId: 'AC-PRUEF-A', fromName: '' as ShareableName, kind: 'counter',
        counterDate: '2020-03-30', counterStartTime: '08:30', receivedAt: '2020-03-01T00:00:00.000Z', ...more,
      });
      const span = takenOver(ev('reise', { endDate: '2020-03-13' }), prop({ counterDurationMinutes: 45 }));
      same('die Spanne wandert mit', [span?.event.date, span?.event.endDate, span?.event.startTime, span?.event.duration, span?.event.customDurationMinutes, span?.scope ?? null],
        ['2020-03-30', '2020-04-01', '08:30', 'custom', 45, null]);
      const one = takenOver(ev('serie', { rrule: 'FREQ=WEEKLY', exdates: ['2020-03-18'] }), prop({ occurrenceDate: '2020-03-25' }));
      same('nur ein Tag der Serie', [one?.event.date, one?.event.rrule ?? null, one?.event.exdates ?? null, one?.event.duration, one?.scope, one?.instanceDate, one?.originalMasterId],
        ['2020-03-30', null, null, '1h', 'one', '2020-03-25', 'serie']);
      same('eine Absage verschiebt nichts', takenOver(ev('reise'), prop({ kind: 'decline' })), null);
    });
    await ctx.step('put-away', async () => {
      const before = readLocal(CONFLICT_DISMISSAL_KEY);
      let found: string | null = null;
      try {
        writeLocal(CONFLICT_DISMISSAL_KEY, '[]');
        const pair = [ev('a'), ev('b', { startTime: '10:30' })];
        const open = () => findConflicts([pair], '2020-03-11', 1, loadConflictDismissals()).map((c) => c.key);
        const first = open();
        if (first.length !== 1) found = `${first.length} Konflikte statt 1`;
        else {
          dismissConflictKey(first[0]);
          dismissConflictKey(first[0]);
          if (open().length !== 0) found = 'der weggelegte Konflikt steht wieder da';
          else if (loadConflictDismissals().size !== 1) found = 'zweimal weglegen steht zweimal da';
        }
      } finally {
        if (before === null) dropLocal(CONFLICT_DISMISSAL_KEY);
        else writeLocal(CONFLICT_DISMISSAL_KEY, before);
      }
      if (found) throw new Error(found);
    });
  },
});
