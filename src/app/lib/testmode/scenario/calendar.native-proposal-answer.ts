import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { CalendarEvent } from '@/app/types';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { actCard, CoreCard, whenCards } from '@/app/lib/core/app-core';
import { INBOX_KEY, loadInbox, removeInboxEntry } from '@/app/lib/calendar-proposals';
import { askDay } from '@/app/lib/day-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4477ny (card 5 5.30): the guardian's side of a child's proposal and the
 * child taking the answer over, asked as the native app asks
 * (`ChildProposals`, `CalendarOutbox.proposalAnswer`): the proposal stands
 * in the guardian's list once, also when it comes again; a yes plans one
 * appointment of the guardian (card 5 `events` `upsertPlan`); the answer
 * waits in the queue under its own row; on the child's device it counts only
 * from the guardian asked, a yes files his appointment, a second guardian's
 * yes none (`alt` `proposalAnswer`). Made-up ids; the list is put back as it
 * was, no appointment is stored and nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.native-proposal-answer',
  texts: {
    title: 'Native: Eltern beantworten den Vorschlag',
    steps: {
      inbox: 'Vorschlag steht einmal in der Liste',
      approve: 'Annehmen macht einen Termin daraus',
      queue: 'Antwort wartet, bis das Kind sie hat',
      applied: 'Beim Kind zählt nur die Antwort der Gefragten',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const proposalId = `tm-wish-${nonce}`;
    const guardian = `tm-guardian-${nonce}`;
    const eventId = `tm-wish-ev-${nonce}`;
    const ackId = `tm-answer-ack-${nonce}`;
    const wish = { proposalId, childDeviceId: `tm-child-${nonce}`, childName: 'Testkind', title: 'Testlauf', date: '2030-03-04', startTime: '15:00', duration: '30min' };
    const response = { _t: 'calendar_proposal_response', proposalId, parentDeviceId: guardian, parentName: 'Testperson', approved: true, eventId, _ob: ackId };
    const before = readLocal(INBOX_KEY);
    try {
      await ctx.step('inbox', async () => {
        const file = () => actCard<string>(CoreCard.Account, { childCalendar: { op: 'addInbox', proposal: JSON.stringify({ ...wish, parentDeviceId: guardian, createdAt: new Date().toISOString() }), at: new Date().toISOString() } });
        file();
        file();
        const mine = loadInbox().filter((p) => p.proposalId === proposalId);
        if (mine.length !== 1 || mine[0].resolved || mine[0].title !== 'Testlauf') throw new Error(`the guardian's list holds ${JSON.stringify(mine)}`);
      });
      await ctx.step('approve', async () => {
        const ev = { id: eventId, title: wish.title, date: wish.date, startTime: wish.startTime, duration: wish.duration, reminder: 'none', reminders: [], color: 'pink', invitees: [{ deviceId: wish.childDeviceId, displayName: 'Testkind', status: 'accepted' }] };
        const plan = askDay<{ next: CalendarEvent[]; changed: unknown[] }>('events', 'upsertPlan', { ev, me: guardian, newId: `tm-other-${nonce}`, events: [] });
        const made = plan.next[0];
        if (plan.next.length !== 1 || made.id !== eventId || made.organizerDeviceId !== guardian || !made.updatedAt) throw new Error(`the yes plans ${JSON.stringify(plan.next)}`);
        removeInboxEntry(proposalId);
        if (loadInbox().some((p) => p.proposalId === proposalId)) throw new Error('the answered proposal still waits');
      });
      await ctx.step('queue', async () => {
        const item = { kind: 'proposal_response', proposalId, response, ackId };
        const plan = askDay<{ row: string | null; receipt: string | null; order: Record<string, unknown> }>('invitations', 'park', { orders: [], item });
        if (plan.row !== 'calendar-proposal-response' || plan.receipt !== ackId) throw new Error(`parked as ${JSON.stringify([plan.row, plan.receipt])}`);
        const step = askDay<{ do: string; way?: string }>('invitations', 'step', { item: plan.order, acks: true });
        if (step.do !== 'send' || step.way !== 'response') throw new Error(`the resend does ${JSON.stringify(step)}`);
      });
      await ctx.step('applied', async () => {
        type Plan = { need?: string[]; verdict?: string; status?: string; invitation?: { eventId: string; organizerDeviceId: string } };
        const res = askDay<Record<string, unknown> | null>('wire', 'proposalResponse', { raw: response });
        if (!res) throw new Error('the child cannot read the answer');
        const entry = { ...wish, proposalGroupId: `tm-group-${nonce}`, parentDeviceId: guardian, status: 'pending' };
        const answer = (outbox: unknown[], proven?: boolean) => askDay<Plan>('alt', 'proposalAnswer', { outbox, res, peer: guardian, ...(proven === undefined ? {} : { proven }) });
        if (answer([entry]).need?.[0] !== guardian) throw new Error('the answer is not bound to the guardian asked');
        if (answer([entry], false).verdict !== 'notYet') throw new Error('a stranger\'s answer counts');
        if (answer([]).verdict !== 'never') throw new Error('an answer to no proposal is filed');
        const yes = answer([entry], true);
        if (yes.status !== 'approved' || yes.invitation?.eventId !== eventId || yes.invitation.organizerDeviceId !== guardian) throw new Error(`the yes files ${JSON.stringify(yes)}`);
        const second = answer([entry, { ...entry, proposalId: `${proposalId}-b`, status: 'approved' }], true);
        if (second.status !== 'approved' || second.invitation) throw new Error('the second guardian\'s yes files a second appointment');
      });
    } finally {
      if (before === null) dropLocal(INBOX_KEY);
      else writeLocal(INBOX_KEY, before);
    }
  },
});
