import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { loadCalendarEvents, saveCalendarEvents } from '@/app/lib/calendar-events-store';
import { loadCalendarPending } from '@/app/lib/calendar-invitations';
import type { CalendarEvent } from '@/app/types';
import { resolvePeerName } from '@/app/lib/app-helpers';
import { deriveRoomId } from '@/app/auth/share';
import { whenCards } from '@/app/lib/core/app-core';
import { CHAT_EVENTS, hasReceipt, newNonce, partnerContact, testText, waitFor } from '@/app/lib/testmode/peer';

/**
 * 3461bm: an appointment with the partner as invitee — the partner's device
 * accepts it, then it is called off and the partner confirms the cancel came.
 * The own test appointment is gone again at the end.
 */
export default scenarioOf({
  id: 'calendar.invite',
  texts: {
    title: 'Termin mit Partner',
    steps: {
      partner: 'Partner wählen',
      invite: 'Einladen',
      accepted: 'Partner sagt zu',
      cancel: 'Absagen',
      cancelSeen: 'Partner sieht die Absage',
    },
  },
  timeoutMs: 240_000,
  async run(ctx) {
    // 3897a: the own appointments are read and written by the core's cards module.
    await whenCards();
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    const nonce = newNonce();
    const id = `testlauf-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev: CalendarEvent = {
      id,
      title: testText('calendar.invite', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: 'none',
      reminders: [],
      color: 'blue',
      organizerDeviceId: identity.deviceId,
      invitees: [{ deviceId: p.deviceId, displayName: resolvePeerName(p.deviceId), status: 'pending' }],
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const removeOwn = () => saveCalendarEvents(loadCalendarEvents().filter((e) => e.id !== id));
    try {
      await ctx.step('invite', async () => {
        saveCalendarEvents([...loadCalendarEvents(), ev]);
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', { detail: { event: ev, inviteeDeviceIds: [p.deviceId] } }));
      });
      await ctx.step('accepted', async () => {
        try {
          await waitFor(
            () => loadCalendarEvents().find((e) => e.id === id)?.invitees?.[0]?.status === 'accepted',
            ['aregoland-calendar-events-changed'],
            90_000,
            ctx.signal,
            `${p.role} hat den Termin nicht angenommen`,
          );
        } catch (err) {
          // 3600: a red names which half failed — the invitation still waiting in
          // the outbox never reached the partner; a cleared one was filed there
          // (the door's receipt) and the acceptance did not come back.
          if (ctx.signal.aborted) throw err;
          const waiting = loadCalendarPending(deriveRoomId(identity.deviceId, p.deviceId))
            .some((item) => item.kind === 'invite' && item.eventId === id);
          const failed = err instanceof Error ? err.message : String(err);
          throw new Error(`${failed} — ${waiting ? 'die Einladung liegt noch im Ausgang (nicht zugestellt)' : 'die Einladung wurde zugestellt, die Zusage kam nicht zurück'}`);
        }
      });
      await ctx.step('cancel', async () => {
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
          detail: { eventId: id, inviteeDeviceIds: [p.deviceId], origin: 'deleted', senderDeviceId: identity.deviceId, deletedAt: new Date().toISOString() },
        }));
        removeOwn();
      });
      await ctx.step('cancelSeen', () =>
        waitFor(() => hasReceipt(p.deviceId, `${nonce}c`), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat die Absage nicht bestätigt`));
    } finally {
      removeOwn();
    }
  },
});
