import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { buildCalendarInviteMessage, invitationsToEvents, inviteTargets, type ReceivedInvitation } from '@/app/lib/calendar-invitations';
import type { CalendarEvent } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { wireName } from '@/app/lib/shareable-name';

/**
 * 4115r (card 5, 5.4/5.6): the viewers of a group entry. A member who is not
 * invited but ticked under „Sichtbarkeit“ gets the entry too, once, marked
 * view-only; an invitee who is also a viewer stays an invitee; the shield
 * still blocks a viewer outside its release list, and then there is no viewer
 * mark; a received viewer invitation shows without answer buttons. Pure:
 * made-up ids and entries, nothing of the person's is written (no answer is
 * given — `answerInvitation` would store it). The viewer rules run in the
 * core's cards module (4148), so the run waits for it first.
 */
export default scenarioOf({
  id: 'calendar.viewers',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const name = (n: string) => wireName(n);
    const me = 'tm-viewers-me';
    const k = 'tm-viewers-invitee';
    const e = 'tm-viewers-viewer';
    const entry = (extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
      id: 'tm-viewers-entry',
      title: 'Elternabend',
      date: '2030-03-04',
      startTime: '19:00',
      duration: '1h',
      color: 'blue',
      organizerDeviceId: me,
      invitees: [{ deviceId: k, displayName: name('K'), status: 'pending' }],
      ...extra,
    } as CalendarEvent);
    await ctx.step('targets', async () => {
      const both = inviteTargets(entry({ viewers: [e, k] }), me);
      if (both.length !== 2 || !both.includes(e) || !both.includes(k)) throw new Error(`with viewers the entry goes to ${JSON.stringify(both)}`);
      const only = inviteTargets(entry(), me);
      if (only.length !== 1 || only[0] !== k) throw new Error(`without viewers the entry goes to ${JSON.stringify(only)}`);
    });
    await ctx.step('mark', async () => {
      const ev = entry({ viewers: [e, k] });
      const toViewer = buildCalendarInviteMessage(ev, e, name('Organizer'), me);
      if (toViewer.viewer !== true || toViewer.title !== 'Elternabend') throw new Error(`a viewer gets ${JSON.stringify(toViewer)}`);
      const toInvitee = buildCalendarInviteMessage(ev, k, name('Organizer'), me);
      if (toInvitee.viewer) throw new Error('an invitee is marked as a viewer');
      const shielded = buildCalendarInviteMessage(entry({ viewers: [e], shielded: true, shieldedRecipients: [k] }), e, name('Organizer'), me);
      if (shielded.blocked !== true || shielded.viewer || shielded.title) throw new Error(`a shielded entry reaches a viewer as ${JSON.stringify(shielded)}`);
    });
    await ctx.step('answer', async () => {
      const received: ReceivedInvitation = {
        eventId: 'tm-viewers-received',
        title: 'Elternabend',
        date: '2030-03-04',
        startTime: '19:00',
        duration: '1h',
        organizerDeviceId: 'tm-viewers-organizer',
        organizerName: name('Organizer'),
        viewer: true,
        myStatus: 'pending',
        receivedAt: '2030-03-01T10:00:00.000Z',
      } as ReceivedInvitation;
      const [shown] = invitationsToEvents([received]);
      if (!shown || shown.viewOnly !== true) throw new Error(`a viewer invitation shows as ${JSON.stringify(shown)}`);
      const [plain] = invitationsToEvents([{ ...received, viewer: undefined }]);
      if (!plain || plain.viewOnly) throw new Error('an invitation is shown view-only');
    });
  },
});
