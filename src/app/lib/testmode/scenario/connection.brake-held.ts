import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { savePendingMessage, loadHistory, saveHistory } from '@/app/lib/chats';
import { deriveRoomId } from '@/app/auth/share';
import { deliveryOrderPot, loadOrders, onBrakeHeld, removeOrders, takeBrakeTurn, type DeliveryOrder } from '@/app/lib/delivery-queue';
import { onDoorSendNoted } from '@/app/lib/resend-spacing';
import { whenCards } from '@/app/lib/core/app-core';
import { CHAT_EVENTS, hasReceipt, newNonce, partnerContact, testText, waitFor } from '@/app/lib/testmode/peer';
import { clockStamp } from '@/app/lib/clock-format';
import { applyHaveAnswer, beginHaveAsk } from '@/app/lib/contact-delivery';
import { SENDING_RESEND_EVENT, type SendingResendDetail } from '@/app/lib/sending-resend';

/**
 * 6863 (card 0 0.79, 0.69): a waiting text reaches a contact whose app is open
 * although another own device keeps trying. Two texts lay 30 min on standing
 * lines because the sender's own Nest counted a blind try before every new
 * line, and each rise began the 90-s brake anew. `rising`: a count that rises
 * every 15 s holds the order one brake and not longer; after the turn a new
 * rise brakes again. `again`: a held order says when to look again. `missing`:
 * the contact's „not here" lifts the brake at once — for that contact and that
 * text only, never for a file. `line`: a real text to a partner, its count
 * raised every 10 s as a Nest does; it goes over the line from this device and
 * the partner answers. The first three on made-up orders, nothing stored.
 */
const BRAKE_TEST_MS = 90_000;

const BRAKE_TEST_NEST = 'testlauf-nest';

export default scenarioOf({
  id: 'connection.brake-held',
  texts: {
    title: 'Eine wartende Nachricht geht hinaus, auch wenn mein Nest es ständig selbst versucht',
    steps: {
      rising: 'Steigt der Zähler eines anderen eigenen Geräts immer weiter, wartet die Nachricht höchstens 90 Sekunden',
      again: 'Eine gebremste Nachricht nennt, wann wieder nach ihr gesehen wird',
      missing: 'Sagt der Kontakt, dass die Nachricht fehlt, geht sie sofort, eine Datei nicht',
      line: 'Eine echte Nachricht geht von diesem Gerät über die Leitung, und der Partner antwortet',
    },
  },
  timeoutMs: 180_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const peer = `testlauf-${nonce}`;
    const t0 = Date.now();
    const order = (receipt: string, tries: number, over: Partial<DeliveryOrder> = {}): DeliveryOrder => ({
      id: `${peer}|${receipt}`, family: 'text', kind: 'message', target: peer, receipt,
      order: { msgId: receipt, text: 'testlauf' }, attemptsBy: { [BRAKE_TEST_NEST]: tries }, ...over,
    }) as unknown as DeliveryOrder;
    await ctx.step('rising', async () => {
      const r = `rising-${nonce}`;
      let tries = 1;
      for (let at = 0; at < BRAKE_TEST_MS; at += 15_000) {
        if (takeBrakeTurn(order(r, tries), t0 + at)) throw new Error(`the brake let the order go after ${at / 1000} s, another device had just tried`);
        tries += 1;
      }
      if (!takeBrakeTurn(order(r, tries), t0 + BRAKE_TEST_MS)) throw new Error('a count that keeps rising holds the order past 90 s (#455)');
      if (!takeBrakeTurn(order(r, tries), t0 + BRAKE_TEST_MS + 1_000)) throw new Error('the same count holds the order again after its turn');
      if (takeBrakeTurn(order(r, tries + 1), t0 + BRAKE_TEST_MS + 2_000)) throw new Error('a new try of another device after the turn does not brake');
    });
    await ctx.step('again', async () => {
      const heard: Array<[string, number]> = [];
      const off = onBrakeHeld((target, due) => { if (target === peer) heard.push([target, due]); });
      try {
        const o = order(`again-${nonce}`, 1);
        takeBrakeTurn(o, t0);
        takeBrakeTurn(o, t0 + 60_000);
        takeBrakeTurn(o, t0 + BRAKE_TEST_MS);
      } finally { off(); }
      const dues = heard.map(([, due]) => due).join(',');
      if (dues !== `${BRAKE_TEST_MS},${BRAKE_TEST_MS - 60_000}`) throw new Error(`a held order names „${dues}" ms until its turn`);
    });
    await ctx.step('missing', async () => {
      const room = deriveRoomId(peer, `testlauf-me-${nonce}`);
      const [lies, there, file] = [`lies-${nonce}`, `there-${nonce}`, `file-${nonce}`];
      const ask = beginHaveAsk(room, [lies, there, file].map((id) => ({ id, k: 'msg' as const })));
      const none = async () => { /* made-up ids: nothing to clear */ };
      if (!(await applyHaveAnswer(room, ask.pid, [there], { messages: none, packets: none }))) throw new Error('the answer did not belong to the open ask');
      const now = Date.now();
      if (!takeBrakeTurn(order(lies, 3), now)) throw new Error('the contact said the text is not there, the brake still holds it');
      if (takeBrakeTurn(order(there, 3), now)) throw new Error('a text the contact already has passes the brake');
      if (takeBrakeTurn(order(file, 3, { family: 'file', kind: 'file' } as Partial<DeliveryOrder>), now)) throw new Error('a file passes the brake while another device may be sending it');
      if (takeBrakeTurn(order(lies, 3, { id: `other-${peer}|${lies}`, target: `other-${peer}` }), now)) throw new Error("one contact's answer lifts the brake for another");
    });
    await ctx.step('line', async () => {
      const p = await partnerContact();
      const { identity } = getTestBridge();
      const room = deriveRoomId(identity.deviceId, p.deviceId);
      const sentAt = Date.now();
      const msgId = `testlauf-${sentAt}-${nonce}`;
      const waiting = () => loadOrders(p.deviceId).find((o) => o.receipt === msgId);
      let tries = 0;
      const nestTries = () => {
        const o = waiting();
        if (!o) return;
        tries += 1;
        void deliveryOrderPot.applyUpsert({ ...o, attemptsBy: { ...o.attemptsBy, [BRAKE_TEST_NEST]: tries } }, {} as Parameters<typeof deliveryOrderPot.applyUpsert>[1]);
      };
      let went = false;
      const offSend = onDoorSendNoted((kind, roomId) => { if (kind === 'message' && roomId === room) went = true; });
      let raise: ReturnType<typeof setInterval> | undefined;
      try {
        const text = testText('connection.brake-held', nonce);
        saveHistory(room, [...loadHistory(room), { id: msgId, text, sender: 'me', timestamp: clockStamp(sentAt), at: sentAt, status: 'sent', type: 'text' }]);
        if (!savePendingMessage(room, msgId, text, undefined, undefined, sentAt)) throw new Error('the queue did not take the text');
        nestTries();
        if (waiting()?.attemptsBy?.[BRAKE_TEST_NEST] !== 1) throw new Error("the other device's try does not stand in the order");
        raise = setInterval(nestTries, 10_000);
        window.dispatchEvent(new CustomEvent<SendingResendDetail>(SENDING_RESEND_EVENT, { detail: { rooms: [room] } }));
        await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 150_000, ctx.signal, `${p.role} hat nicht geantwortet, der Text ${waiting() ? 'wartet noch' : 'ging hinaus'}`);
        if (!went) throw new Error('the text arrived, but not over this device');
      } finally {
        if (raise) clearInterval(raise);
        offSend();
        if (waiting()) removeOrders(p.deviceId, [msgId]);
      }
    });
  },
});
