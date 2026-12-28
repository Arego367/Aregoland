import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { actCard, CoreCard, whenCards } from '@/app/lib/core/app-core';
import { loadOutbox, OUTBOX_KEY, setOutboxStatus } from '@/app/lib/calendar-proposals';
import { askDay } from '@/app/lib/day-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4477nx (card 5 5.30): a child's proposal to its guardians, asked as the
 * native app asks (`DayView.propose`, `CalendarOutbox.proposal`): it stands
 * in the child's outbox as pending (card 2 `childCalendar`), the packet reads
 * on the guardian's side with everything the child typed (card 5 `wire`
 * `proposal`), the queue holds it under its own row until the guardian's
 * receipt clears it (`invitations` `park`, `step`, `byAck`), and the answer
 * shows on the outbox entry. Made-up ids; the outbox is put back as it was,
 * nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.native-proposal',
  texts: {
    title: 'Native: Kind schlägt einen Termin vor',
    steps: {
      outbox: 'Vorschlag steht beim Kind und wartet',
      packet: 'Eltern lesen alles, was das Kind schrieb',
      queue: 'Wartet, bis die Eltern ihn haben',
      answer: 'Antwort steht am Vorschlag',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const proposalId = `tm-wish-${nonce}`;
    const ackId = `tm-wish-ack-${nonce}`;
    const wish = { proposalId, childDeviceId: `tm-child-${nonce}`, childName: 'Testkind', title: 'Testlauf', date: '2030-03-04', startTime: '15:00', duration: '30min', note: 'Testnotiz' };
    const packet = { _t: 'calendar_proposal', ...wish, _ob: ackId };
    const item = { kind: 'proposal', proposalId, proposal: packet, ackId };
    const before = readLocal(OUTBOX_KEY);
    try {
      await ctx.step('outbox', async () => {
        const stored = { ...wish, proposalGroupId: `tm-group-${nonce}`, parentDeviceId: `tm-guardian-${nonce}`, createdAt: new Date().toISOString() };
        actCard<string>(CoreCard.Account, { childCalendar: { op: 'addOutbox', proposal: JSON.stringify(stored) } });
        const last = loadOutbox().at(-1);
        if (last?.proposalId !== proposalId || last.status !== 'pending') throw new Error(`the outbox ends with ${JSON.stringify(last)}`);
      });
      await ctx.step('packet', async () => {
        const read = askDay<Record<string, unknown> | null>('wire', 'proposal', { raw: packet });
        if (!read) throw new Error('the guardian cannot read the packet');
        for (const [k, v] of Object.entries(wish)) {
          if (read[k] !== v) throw new Error(`„${k}" arrives as ${JSON.stringify(read[k])}`);
        }
      });
      await ctx.step('queue', async () => {
        const plan = askDay<{ row: string | null; receipt: string | null; order: Record<string, unknown> }>('invitations', 'park', { orders: [], item });
        if (plan.row !== 'calendar-proposal' || plan.receipt !== ackId) throw new Error(`parked as ${JSON.stringify([plan.row, plan.receipt])}`);
        const step = askDay<{ do: string; way?: string; row?: string }>('invitations', 'step', { item: plan.order, acks: true });
        if (step.do !== 'send' || step.way !== 'proposal' || step.row !== 'calendar-proposal') throw new Error(`the resend does ${JSON.stringify(step)}`);
        const cleared = askDay<{ receipts: string[] }>('invitations', 'byAck', { orders: [{ receipt: ackId, order: plan.order }], ackIds: [ackId] });
        if (cleared.receipts.length !== 1 || cleared.receipts[0] !== ackId) throw new Error('the guardian\'s receipt leaves the proposal waiting');
      });
      await ctx.step('answer', async () => {
        setOutboxStatus(proposalId, 'approved');
        const last = loadOutbox().at(-1);
        if (last?.proposalId !== proposalId || last.status !== 'approved') throw new Error(`after the yes the entry reads ${JSON.stringify(last)}`);
      });
    } finally {
      if (before === null) dropLocal(OUTBOX_KEY);
      else writeLocal(OUTBOX_KEY, before);
    }
  },
});
