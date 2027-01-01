import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveRoomId } from '@/app/auth/share';
import { deleteChatMessages } from '@/app/lib/chat-removals';
import { loadPendingMessages } from '@/app/lib/chats';
import { copiesOf, settleWithdrawals } from '@/app/lib/send-withdraw';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { CHAT_EVENTS, deleteForBothWith, hasReceipt, newNonce, partnerContact, sendText, sendTextWithId, testText, waitFor } from '@/app/lib/testmode/peer';
import type { TestRoleName } from '@/app/lib/testmode/roles-api';
import { partnerSaid } from '@/app/lib/testmode/scenario-shared';
import { TAKE_BACK_ARRIVE_MS, TAKE_BACK_AWAY_MS, TAKE_BACK_FREE_WAIT_MS, TAKE_BACK_GOES_MS, TAKE_BACK_LOOK_MS, TAKE_BACK_SCENARIO, takeBackReadyNonce, takeBackText } from '@/app/lib/testmode/take-back-partner';

/**
 * 7218 (card 4.89, goal of the sheet): a message deleted „für mich" before it
 * was delivered never reaches the other person, seen at the other person. The
 * partner (take-back-partner.ts) is away like a closed app; this device writes
 * two texts, waits until both lie sealed outside, deletes the first as the
 * chat's menu does, and the partner, back, says what it got. Green only when
 * the second text arrived and the first did not. `chat.take-back` checks the
 * queue, the group, the cleared chat and a deletion without a network on one
 * device; picture, voice message and a contact's Nest are the checklist's (P617).
 * Once a day on one role: the partner is off for {@link TAKE_BACK_AWAY_MS}.
 */
const ROLE: TestRoleName = 'freund';
const STEPS = ['partner', 'away', 'sent', 'deleted', 'arrived'];

export default scenarioOf({
  id: TAKE_BACK_SCENARIO,
  texts: {
    title: 'Vor der Zustellung gelöscht: beim Empfänger kommt nichts an',
    steps: {
      partner: 'Der Empfänger ist bereit',
      away: 'Der Empfänger ist weg, keine Leitung steht',
      sent: 'Zwei Nachrichten warten auf ihn',
      deleted: 'Die erste ist gelöscht, auch ihre Kopie außerhalb',
      arrived: 'Zurück bekommt er nur die zweite',
    },
  },
  timeoutMs: TAKE_BACK_FREE_WAIT_MS + 8 * 60_000,
  async run(ctx) {
    if (ctx.role !== ROLE) {
      for (const step of STEPS) ctx.skip(step, `runs on ${ROLE}; the recipient's half answers on its partner`);
      return;
    }
    const nonce = newNonce();
    const { manager, identity } = getTestBridge();
    const p = await ctx.step('partner', async () => {
      const peer = await partnerContact();
      await sendText(peer.deviceId, testText(TAKE_BACK_SCENARIO, nonce));
      const said = () => partnerSaid(peer.deviceId, takeBackReadyNonce(nonce)) ?? partnerSaid(peer.deviceId, nonce);
      await waitFor(() => said() !== null, CHAT_EVENTS, TAKE_BACK_FREE_WAIT_MS + 60_000, ctx.signal, `${peer.role} hat nicht geantwortet`);
      if (said() !== 'frei') throw new Error(`${peer.role}: ${said()}`);
      return peer;
    });
    const readyAt = Date.now();
    const room = deriveRoomId(identity.deviceId, p.deviceId);
    const made: string[] = [];
    try {
      await ctx.step('away', () => waitFor(() => manager.pairChannel(room)?.readyState !== 'open' && Date.now() > readyAt + TAKE_BACK_GOES_MS,
        [], TAKE_BACK_GOES_MS + 20_000, ctx.signal, `die Leitung zu ${p.role} steht noch`));
      await ctx.step('sent', async () => {
        for (const kind of ['weg', 'bleibt'] as const) made.push(await sendTextWithId(p.deviceId, takeBackText(kind, nonce)));
        const waits = (id: string) => loadPendingMessages(room).some((m) => m.msgId === id);
        if (!made.every(waits)) throw new Error('eine der beiden Nachrichten steht nicht in der Warteschlange');
        // The copy outside is what used to arrive although the message was deleted.
        await waitFor(() => made.every((id) => copiesOf(id).length > 0), [], 20_000, ctx.signal, 'es liegt keine versiegelte Kopie beim Relay oder Nest');
      });
      await ctx.step('deleted', async () => {
        deleteChatMessages(room, [made[0]]);
        await waitFor(() => { void settleWithdrawals(); return copiesOf(made[0]).length === 0; }, [], 20_000, ctx.signal, 'die Kopie der gelöschten Nachricht liegt noch außerhalb');
        if (!copiesOf(made[1]).length) throw new Error('auch die Kopie der zweiten Nachricht ist weg');
        if (Date.now() > readyAt + TAKE_BACK_GOES_MS + TAKE_BACK_AWAY_MS) throw new Error('das Löschen dauerte länger, als der Empfänger weg war');
      });
      await ctx.step('arrived', async () => {
        await waitFor(() => hasReceipt(p.deviceId, nonce) || partnerSaid(p.deviceId, nonce) !== null, CHAT_EVENTS,
          TAKE_BACK_AWAY_MS + TAKE_BACK_ARRIVE_MS + TAKE_BACK_LOOK_MS + 60_000, ctx.signal, `${p.role} hat nach der Rückkehr nicht geantwortet`);
        const why = partnerSaid(p.deviceId, nonce);
        if (why !== null) throw new Error(`${p.role}: ${why}`);
      });
    } finally {
      for (const id of made) await deleteForBothWith(p.deviceId, id).catch(() => false);
      deleteChatMessages(room, made);
    }
  },
});
