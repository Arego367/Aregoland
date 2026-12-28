import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { loadPendingMessages } from '@/app/lib/chats';
import { deriveRoomId } from '@/app/auth/share';
import { CHAT_EVENTS, hasReceipt, newNonce, partnerContact, sendTextWithId, testText, waitFor } from '@/app/lib/testmode/peer';
import { readChatSendingStates } from '@/app/lib/sending-read';
import { buildContactDelta } from '@/app/lib/contact-delivery';

/**
 * 5984ba (card 4.77): outbox-first between people. The text is put into its
 * queue before it goes out, and only the partner's receipt takes it out again
 * — out of the text queue and out of the send history the „was kam seit X?"
 * answer reads. Before the receipt the message is either still queued or
 * already cleared by it, never neither: a delivered state without a receipt
 * would mean „sent = out", the rule 4.77 replaced.
 */
export default scenarioOf({
  id: 'chat.receipt-queue',
  texts: {
    title: 'Warteschlange bis zur Quittung',
    steps: {
      partner: 'Partner wählen',
      send: 'Nachricht steht vor dem Senden in der Warteschlange',
      receipt: 'Partner bestätigt',
      cleared: 'Die Quittung leert Warteschlange und Sende-Historie',
    },
  },
  timeoutMs: 150_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const { identity } = getTestBridge();
    const room = deriveRoomId(identity.deviceId, p.deviceId);
    const queued = () => loadPendingMessages(room).some((m) => m.msgId === msgId);
    const inHistory = () => buildContactDelta(room, 0).entries.some((e) => e.kind === 'msg' && e.domKey === msgId);
    let msgId = '';
    await ctx.step('send', async () => {
      msgId = await sendTextWithId(p.deviceId, testText('chat.receipt-queue', nonce));
      const state = (await readChatSendingStates([msgId])).states.get(msgId) ?? null;
      if (!queued() && state !== 'delivered') throw new Error(`die Nachricht steht nicht in der Warteschlange (Zustand ${state ?? 'unbekannt'})`);
    });
    await ctx.step('receipt', async () => {
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 120_000, ctx.signal, `${p.role} hat nicht geantwortet`);
      const until = Date.now() + 20_000;
      let state: string | null = null;
      while (Date.now() < until && !ctx.signal.aborted) {
        state = (await readChatSendingStates([msgId])).states.get(msgId) ?? null;
        if (state === 'delivered') return;
        await new Promise((r) => setTimeout(r, 1_000));
      }
      throw new Error(`die Antwort kam, die Quittung nicht (Zustand ${state ?? 'unbekannt'})`);
    });
    await ctx.step('cleared', async () => {
      if (queued()) throw new Error('die Quittung kam, die Nachricht steht noch in der Warteschlange');
      if (inHistory()) throw new Error('die Quittung kam, die Nachricht steht noch in der Sende-Historie');
    });
  },
});
