import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { type ReceivedInvitation } from '@/app/lib/calendar-invitations';
import type { CalendarEvent } from '@/app/types';
import { deliveryAsk } from '@/app/lib/core/delivery-core';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay, askDay } from '@/app/lib/day-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4477jj (card 5 5.6, 5.25): the appointment card of an invitation, asked as
 * the native app asks (`DayView.card`, `CalendarSendingRead`): my answer is
 * stored and goes to the organizer, a declined invitation stays only while
 * its answer is on its way; the line says in delivery, delivered, not
 * delivered; „Erneut senden“ names only the invitee whose invitation ended;
 * a withdrawn invitation kept becomes an own appointment without an
 * organizer. Made-up ids; the test invitation is taken out again, no own
 * appointment is stored and nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.native-invitation-card',
  texts: {
    title: 'Native: Einladung auf der Termin-Karte',
    steps: {
      answer: 'Antwort gespeichert, abgelehnte bleibt bis zur Zustellung',
      line: 'Zeile zeigt Zustellung der Antwort',
      resend: 'Erneut senden nur an die Offenen',
      withdrawn: 'Zurückgezogene behalten oder löschen',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const eventId = `tm-card-${nonce}`;
    const organizer = `tm-organizer-${nonce}`;
    const now = Date.now();
    const invite = { eventId, title: 'Testlauf', date: '2030-03-04', startTime: '15:00', duration: '1h', organizerDeviceId: organizer, organizerName: 'Testperson' };
    const stored = () => askDay<ReceivedInvitation[]>('invitations', 'load', {}).filter((i) => i.eventId === eventId);
    const record = (id: string, parked: string[], reached: string[] = []) => JSON.stringify({
      id,
      parked: Object.fromEntries(parked.map((d) => [d, `r-${d}`])),
      reached: Object.fromEntries(reached.map((d) => [d, `r-${d}`])),
      updatedAt: new Date(now).toISOString(),
    });
    const order = (kind: string, target: string, triesUntil: number) => ({ target, receipt: `r-${target}`, triesUntil, kind, eventId });
    try {
      await ctx.step('answer', async () => {
        actDay('invitations', 'add', { inv: invite, tombstoned: false });
        if (stored()[0]?.myStatus !== 'pending') throw new Error(`the new invitation stands as ${JSON.stringify(stored())}`);
        const way = askDay<{ send: boolean; organizer?: string } | null>('invitations', 'answerWay', { eventId });
        if (!way?.send || way.organizer !== organizer) throw new Error(`the answer goes ${JSON.stringify(way)}`);
        actDay('invitations', 'rsvp', { eventId, status: 'declined' });
        const list = stored();
        const need = askDay<{ need?: Array<{ k: string; t: string }> }>('invitations', 'toEvents', { list }).need;
        if (need?.length !== 1 || need[0].k !== 'keep' || need[0].t !== eventId) throw new Error(`a declined one asks ${JSON.stringify(need)}`);
        const shown = (keep: boolean) => askDay<CalendarEvent[]>('invitations', 'toEvents', { list, ans: [keep] }).length;
        if (shown(true) !== 1 || shown(false) !== 0) throw new Error('a declined invitation does not follow its answer');
      });
      await ctx.step('line', async () => {
        const state = (reached: string[], orders: unknown[]) => deliveryAsk<{ state: string | null }>({
          q: 'srState', kind: 'answer', id: eventId, record: record(`answer:${eventId}`, [organizer], reached), calendar: orders, same: [], now,
        }).state;
        const got = [state([], [order('rsvp', organizer, now + 60_000)]), state([organizer], []), state([], [order('rsvp', organizer, now - 1)])];
        if (got.join() !== 'in-delivery,delivered,not-delivered') throw new Error(`the line reads ${got.join(', ')}`);
      });
      await ctx.step('resend', async () => {
        const [a, b] = [`tm-a-${nonce}`, `tm-b-${nonce}`];
        const r = deliveryAsk<{ state: string | null; endedInvitees: string[]; endedRemoved: string[] }>({
          q: 'srState', kind: 'invitation', id: eventId, invitees: [a, b], me: organizer,
          record: record(`invite:${eventId}`, [a, b], [a]), first: null, removal: null,
          calendar: [order('invite', b, now - 1)], same: [], now,
        });
        if (r.state !== 'not-delivered' || r.endedInvitees.join() !== b || r.endedRemoved.length !== 0) throw new Error(`sent again to ${JSON.stringify(r)}`);
      });
      await ctx.step('withdrawn', async () => {
        const keep = () => askDay<{ own?: CalendarEvent } | undefined>('invitations', 'keep', { eventId, id: `tm-own-${nonce}` });
        if (keep()) throw new Error('an invitation that stands can be kept');
        actDay('invitations', 'cancel', { eventId, origin: 'removed', at: now });
        if (stored()[0]?.revoked?.origin !== 'removed' || !askDay<boolean>('invitations', 'revoked', { eventId })) throw new Error('the cancellation leaves no mark');
        const own = keep()?.own;
        if (own?.id !== `tm-own-${nonce}` || own.title !== 'Testlauf' || own.organizerDeviceId) throw new Error(`kept as ${JSON.stringify(own)}`);
        actDay('invitations', 'remove', { eventId });
        if (stored().length !== 0) throw new Error('the invitation is still here');
      });
    } finally {
      actDay('invitations', 'remove', { eventId });
    }
  },
});
