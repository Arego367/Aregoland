import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { chatPeerId, clearChatUnread, loadPersistedChats } from '@/app/lib/chats';
import { chatReadTravels, readMarkOf } from '@/app/lib/chat-read-sync';
import { CHAT_EVENTS, hasReceipt, historyWith, newNonce, partnerContact, receiptText, sendText, testText, waitFor } from '@/app/lib/testmode/peer';

/**
 * 3495j: read here — read on the own devices. The partner's answer comes in,
 * opening the chat writes the read mark with the answer's id and hands it on.
 * The other half (a sibling of the same account lowers its count, its notice
 * goes) needs a second device of this account; the test world has none —
 * card 4.129 P97 runs it on two linked devices.
 */
export default scenarioOf({
  id: 'chat.read-mark',
  texts: {
    title: 'Gelesen auf allen Geräten',
    steps: {
      partner: 'Partner wählen',
      answer: 'Antwort des Partners abwarten',
      read: 'Chat lesen',
      mark: 'Lese-Marke für die eigenen Geräte',
    },
  },
  timeoutMs: 150_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    await ctx.step('answer', async () => {
      await sendText(p.deviceId, testText('chat.read-mark', nonce));
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 120_000, ctx.signal, `${p.role} hat nicht geantwortet`);
    });
    const chatId = await ctx.step('read', async () => {
      const row = loadPersistedChats().find((c) => !c.isGroup && !c.identityId && chatPeerId(c) === p.deviceId);
      if (!row) throw new Error(`kein Chat mit ${p.role}`);
      clearChatUnread(row.id);
      return row.id;
    });
    await ctx.step('mark', async () => {
      const answer = historyWith(p.deviceId).find((m) => m.sender === 'them' && m.text.trim() === receiptText(nonce));
      if (!answer) throw new Error('die Antwort steht nicht im Verlauf');
      await waitFor(() => !!readMarkOf(chatId)?.ids.includes(answer.id), [], 10_000, ctx.signal, 'keine Lese-Marke mit der Antwort');
      if (!chatReadTravels()) throw new Error('die Lese-Marke bleibt auf diesem Gerät (Topf chat_read reist nicht)');
    });
  },
});
