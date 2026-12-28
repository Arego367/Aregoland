import { coMemberFramePasses } from '@/app/lib/p2p-manager';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isMyChild } from '@/app/lib/guardian-children';
import { CIRCLE_PENDING_CHANGED } from '@/app/lib/circle-receipts';
import { getVerwalter } from '@/app/auth/identity';
import { shouldDropFromUnknown } from '@/app/lib/menschen-unknown';
import { loadPocketMoneyPending, removePocketMoneyPending, type PocketMoneyEntry } from '@/app/lib/pocket-money';
import { othersOnly } from '@/app/lib/delivery-targets';
import { getAccountRoster } from '@/app/lib/account-devices';
import { deriveRoomId } from '@/app/auth/share';
import { whenCards } from '@/app/lib/core/app-core';
import { heutigerTag } from '@/app/lib/group-timetable';
import { newNonce, partners, RECEIPT_RELOAD_WAIT_MS, RECEIPT_WAIT_MS, waitForPartner } from '@/app/lib/testmode/peer';
import { pollFor } from '@/app/lib/testmode/scenario-shared';

/**
 * 6838 (cards 11.14, 4.12): pocket money arrives and is receipted. With
 * „Nachrichten von Unbekannten" off a guardian's own second device was a
 * stranger to the sender gate, its pocket money dropped without a receipt.
 * `own` — this account's own device is no stranger (asked from a made-up
 * device's side of the line, so no second device is needed); `guardians` — the
 * family's packets of a co-member pass, a plain message does not; `targets` —
 * own devices get no delivery order; `send` and `receipt` — elternteil and its
 * linked child kind send each other a real booking over the line and wait
 * until the receipt clears it. The booking is a `credit`: the receiver places
 * its sender and acknowledges it, but never keeps one that comes over the
 * line (11.14), so nothing stays in either ledger. Every other role skips the
 * last two steps.
 */
export default scenarioOf({
  id: 'family.pocket-receipt',
  texts: {
    title: 'Taschengeld: kommt an und wird quittiert',
    steps: {
      own: 'Ein anderes eigenes Gerät gilt nicht als fremd',
      guardians: 'Taschengeld eines zweiten Verwalters kommt durch, eine Nachricht eines Fremden nicht',
      targets: 'An die eigenen Geräte geht keine Sendung, die auf eine Quittung wartet',
      send: 'Eine Buchung geht an das Kind oder den Verwalter',
      receipt: 'Das andere Gerät quittiert sie',
    },
  },
  timeoutMs: RECEIPT_WAIT_MS + RECEIPT_RELOAD_WAIT_MS + 180_000,
  async run(ctx) {
    await whenCards();
    const { senderVerdict } = await import('@/app/lib/p2p-manager');
    const { identity } = getTestBridge();
    const me = identity.deviceId;
    const nonce = newNonce();
    const other = `testlauf-geraet-${nonce}`;
    const own = getAccountRoster().map((d) => d.deviceId);
    if (!shouldDropFromUnknown(other, me)) ctx.skip('own', 'strangers may write to this device, nothing is dropped');
    else if (!own.includes(me)) ctx.skip('own', 'this device does not stand in its own device list yet');
    else {
      await ctx.step('own', async () => {
        const room = [me, other].sort().join(':');
        const verdict = senderVerdict(room, other);
        if (verdict !== 'pass') throw new Error(`ein eigenes Gerät gilt am Tor für Unbekannte als ${verdict}`);
        if (senderVerdict(room, me) === 'pass') throw new Error('ein fremdes Gerät kommt durch das Tor für Unbekannte');
      });
    }
    await ctx.step('guardians', async () => {
      for (const t of ['pocket_money_config', 'pocket_money_entry', 'pocket_money_request', 'family_reward']) {
        if (!coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines zweiten Verwalters ohne Kontakt wird verworfen`);
      }
      if (coMemberFramePasses('msg', JSON.stringify({ _t: 'msg' }))) throw new Error('eine Einzel-Nachricht eines Fremden kommt durch');
    });
    await ctx.step('targets', async () => {
      const left = othersOnly([me, ...own, other, other], me);
      if (left.join() !== other) throw new Error(`von eigenen Geräten und einem fremden bleiben ${left.length} Ziele statt nur des fremden`);
    });
    const to = ctx.role === 'elternteil' ? 'kind' : ctx.role === 'kind' ? 'elternteil' : null;
    const partner = to ? (await partners()).find((p) => p.role === to) : undefined;
    const linked = !!partner && (ctx.role === 'elternteil' ? isMyChild(partner.deviceId) : getVerwalter().includes(partner.deviceId));
    if (!partner || !linked) {
      for (const step of ['send', 'receipt']) ctx.skip(step, to ? `${to} is not linked to this device yet — house.child-care-times links it` : 'only elternteil and its child kind send each other pocket money');
      return;
    }
    const childId = ctx.role === 'kind' ? me : partner.deviceId;
    const roomId = deriveRoomId(me, partner.deviceId);
    const now = new Date().toISOString();
    const entry: PocketMoneyEntry = { id: `pm-testlauf-${nonce}`, childId, kind: 'credit', amountCents: 1, date: heutigerTag(), createdBy: me, createdAt: now };
    const waiting = () => loadPocketMoneyPending(roomId).find((p) => p.kind === 'entry' && p.entry.id === entry.id);
    let parked = false;
    // Whether the partner said it acknowledges pocket money — else the send alone clears the order.
    let acknowledges = false;
    const look = () => {
      parked ||= !!waiting();
      acknowledges ||= getTestBridge().manager.peerSupportsPocketMoneyAck(roomId);
    };
    window.addEventListener(CIRCLE_PENDING_CHANGED, look);
    try {
      await ctx.step('send', async () => {
        window.dispatchEvent(new CustomEvent('aregoland-send-pocket-money-entry', { detail: { entry, targetDeviceIds: [partner.deviceId] } }));
        if (!await pollFor(async () => { look(); return parked; }, 10_000, ctx.signal)) throw new Error('die Buchung wurde nicht zum Senden vorgemerkt');
      });
      await ctx.step('receipt', async () => {
        const cleared = () => { look(); return !waiting(); };
        await waitForPartner(partner, cleared, [CIRCLE_PENDING_CHANGED], ctx.signal, `${to} hat die Buchung nicht quittiert`)
          .catch((e: unknown) => { throw new Error(`${e instanceof Error ? e.message : String(e)}, ${acknowledges ? 'die Leitung stand' : 'keine Leitung zu ihm'}`); });
        if (!acknowledges) throw new Error(`die Buchung ist weg, aber ${to} hat nie gesagt, dass es Taschengeld quittiert`);
      });
    } finally {
      window.removeEventListener(CIRCLE_PENDING_CHANGED, look);
      const left = waiting();
      if (left) removePocketMoneyPending(roomId, left);
    }
  },
});
