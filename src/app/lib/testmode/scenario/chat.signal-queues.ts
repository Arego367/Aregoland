import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { chatSignalAckGate, chatSignalClearMay, chatSignalKeep, chatSignalMove, chatSignalQueues, chatSignalWrite } from '@/app/lib/chat-signals';
import { buildRestorePackets, canAskForHistory, RESTORE_LIMITS } from '@/app/lib/history-restore';

/**
 * 5984ci (card 4 4.89, 4.85): the waiting chat signals and the history restore,
 * as the core on this device decides them. A correction and a deletion wait
 * once per message, with only the newest correction kept; „delete for both“
 * of a whole chat goes only on a 1:1 chat, and an old mark is moved into the
 * travelling queue once. A receipt clears a signal only on a line with a
 * target. The six queues are swept in their fixed order. A history restore is
 * asked only in an empty 1:1 chat, carries at most 200 messages and stands
 * for 7 days. Only made-up rooms (`testlauf-…`) are asked about; nothing is
 * stored or sent.
 */
export default scenarioOf({
  id: 'chat.signal-queues',
  texts: {
    title: 'Wartende Änderungen und Verlauf zurückholen',
    steps: {
      edit: 'Eine Korrektur wartet einmal je Nachricht, nur die neueste',
      delete: 'Ein Löschen wartet einmal je Nachricht, die Quittung räumt es nur mit Ziel',
      clear: '„Für beide löschen“ geht nur im 1:1-Chat und ersetzt das vorige',
      restore: 'Den Verlauf fragt nur ein leerer 1:1-Chat, höchstens 200 Nachrichten, 7 Tage lang',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const n = `testlauf-${newNonce()}`;
    const pair = `${n}-a:${n}-b`;
    await ctx.step('edit', async () => {
      if (chatSignalKeep('edit') !== 'message') throw new Error('a correction does not wait once per message');
      if (chatSignalWrite(1, 1)) throw new Error('a removal that took nothing away still writes');
      if (!chatSignalWrite(2, 1)) throw new Error('a removal that took a correction away does not write');
    });
    await ctx.step('delete', async () => {
      if (chatSignalKeep('delete') !== 'message') throw new Error('a deletion does not wait once per message');
      const order = chatSignalQueues().join(',');
      if (order !== 'edit,delete,clear,restore-ask,restore-grant,resync') throw new Error(`the queues are swept as ${order}`);
      if (chatSignalAckGate({ ids: 1, target: false })) throw new Error('a receipt clears on a line without a target');
      if (!chatSignalAckGate({ ids: 1, target: true }) || chatSignalAckGate({ ids: 0, target: true })) throw new Error('the receipt gate is wrong');
    });
    await ctx.step('clear', async () => {
      if (!chatSignalClearMay(pair)) throw new Error('„delete for both“ is refused in a 1:1 chat');
      if (chatSignalClearMay(`${n}-group`)) throw new Error('„delete for both“ of a whole chat goes in a group');
      if (chatSignalKeep('clear') !== 'line') throw new Error('a second „delete for both“ does not replace the first');
      if (chatSignalMove({ target: true, marked: true, pending: false }) !== 'lay') throw new Error('an old mark is not laid into the queue');
      if (chatSignalMove({ target: true, marked: true, pending: true }) !== 'unmark') throw new Error('an old mark already in the queue is laid twice');
      if (chatSignalMove({ target: false, marked: true, pending: false }) !== 'skip') throw new Error('an old mark of an unknown room is moved');
    });
    await ctx.step('restore', async () => {
      if (RESTORE_LIMITS.maxMessages !== 200) throw new Error(`a restore carries ${RESTORE_LIMITS.maxMessages} messages, not 200`);
      if (RESTORE_LIMITS.ttlMs !== 7 * 24 * 60 * 60 * 1000) throw new Error('a restore request does not stand 7 days');
      if (!canAskForHistory(pair)) throw new Error('an empty 1:1 chat may not ask for its history');
      if (canAskForHistory(`${n}-group`)) throw new Error('a group may ask for a history');
      if (buildRestorePackets(pair).length) throw new Error('an empty chat gives restore packets');
      if (chatSignalKeep('restore-ask') !== 'line' || chatSignalKeep('restore-grant') !== 'line') throw new Error('a newer ask or yes does not replace the older');
    });
  },
});
