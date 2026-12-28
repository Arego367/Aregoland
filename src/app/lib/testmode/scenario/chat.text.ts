import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { CHAT_EVENTS, hasReceipt, newNonce, partnerContact, sendTextWithId, testText, waitFor } from '@/app/lib/testmode/peer';
import { readChatSendingStates } from '@/app/lib/sending-read';

/** 3461g: a text to a partner device, which answers it — sent and arrived. */
export default scenarioOf({
  id: 'chat.text',
  texts: {
    title: 'Nachricht an Partner',
    steps: {
      partner: 'Partner wählen',
      send: 'Nachricht senden',
      receipt: 'Partner bestätigt',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const msgId = await ctx.step('send', () => sendTextWithId(p.deviceId, testText('chat.text', nonce)));
    await ctx.step('receipt', async () => {
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat nicht geantwortet`);
      // 4892d/j: the partner's device confirmed it holds the text (its
      // receipt, not the wake-up) — the receipt that clears the queue. It is
      // never shown (no sign behind an own message, 4892i), only read here.
      const until = Date.now() + 20_000;
      let state: string | null = null;
      while (Date.now() < until && !ctx.signal.aborted) {
        state = (await readChatSendingStates([msgId])).states.get(msgId) ?? null;
        if (state === 'delivered') return;
        await new Promise((r) => setTimeout(r, 1_000));
      }
      throw new Error(`die Antwort kam, die Quittung nicht (Zustand ${state ?? 'unbekannt'})`);
    });
  },
});
