import { loadPollPending, writePollPending } from '@/app/lib/poll';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { pollReceipts } from '@/app/lib/circle-receipt-queues';
import { stampReceipt } from '@/app/lib/circle-receipts';
import { readCircleGroupStates } from '@/app/lib/sending-read';
import { giveUpCircleGroup } from '@/app/lib/sending-resend';

/**
 * 4219 (0.1.68 „Nicht mehr senden — giving a stuck Sendung up"): the row above
 * the group list stands only at the X, and „Nicht mehr senden" takes exactly
 * the Sendungen whose trying ended — what still tries stays. On this device's
 * own queue, with a made-up group and made-up peers (no ledger record, so
 * nothing travels); both test entries are taken out again at the end.
 */
export default scenarioOf({
  id: 'family.group-give-up',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId;
    if (!me) throw new Error('kein eigenes Gerät — der Lauf kann keine Leitung bilden');
    const nonce = newNonce();
    const group = `tm-giveup-group-${nonce}`;
    const ended = `${me}:tm-giveup-a-${nonce}`;
    const trying = `${me}:tm-giveup-b-${nonce}`;
    const poll = { id: `tm-giveup-poll-${nonce}`, groupId: group, question: 'Testlauf', options: [], multi: false, votes: [], createdBy: me, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    try {
      await ctx.step('park', async () => {
        if (!writePollPending(ended, [stampReceipt(poll, 'group-area', 'tm-giveup-ack-a')])
          || !writePollPending(trying, [stampReceipt(poll, 'group-area', 'tm-giveup-ack-b')])) throw new Error('die Test-Einträge ließen sich nicht ablegen');
        if (readCircleGroupStates().states.get(group) !== 'in-delivery') throw new Error('zwei laufende Einträge stehen nicht als „In Zustellung“ in der Faltung');
      });
      // One fixed end time, read back one ms after it: a slow device that let a
      // ms pass between here and the call no longer ends the entry after `later`.
      const endAt = Date.now();
      const later = endAt + 1;
      await ctx.step('ended', async () => {
        pollReceipts.endTrying(ended, 'tm-giveup-ack-a', endAt);
        const got = readCircleGroupStates(later).states.get(group);
        if (got !== 'not-delivered') throw new Error(`ein beendeter Eintrag macht kein X in der Zeile (${got ?? 'nichts'})`);
      });
      await ctx.step('giveup', async () => {
        const n = giveUpCircleGroup(group, later);
        if (n !== 1 || loadPollPending(ended).length !== 0) throw new Error(`„Nicht mehr senden“ nahm ${n} statt genau den beendeten Eintrag`);
        if (readCircleGroupStates(later).states.get(group) === 'not-delivered') throw new Error('nach „Nicht mehr senden“ steht das X noch');
      });
      await ctx.step('kept', async () => {
        if (loadPollPending(trying).length !== 1) throw new Error('der Eintrag, der noch versucht wird, ging mit');
        if (giveUpCircleGroup(`tm-giveup-other-${nonce}`, later) !== 0) throw new Error('eine andere Gruppe gab etwas auf');
      });
    } finally {
      writePollPending(ended, []);
      writePollPending(trying, []);
    }
  },
});
