import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { matchesOrder } from '@/app/lib/file-order-fetch';
import { getChatMediaBlob } from '@/app/lib/chat-media';

/**
 * 4352c (card 0 0.79 „The file queue in the pot"): a sister device fetches the
 * bytes of a waiting file and files them only if they match the ORDER.
 * `match`: made-up bytes against a made-up order — the right size and hash
 * pass, a wrong hash and an order naming neither do not. `ask` (app with the
 * byte mesh running and an own device reachable): the own devices are asked
 * for a made-up medium nobody holds — the answer is „none", within the idle
 * time, and nothing is filed here.
 */
export default scenarioOf({
  id: 'media.file-orders',
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('match', async () => {
      const bytes = new TextEncoder().encode('testlauf 4352c');
      const blob = new Blob([bytes]);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      if (!(await matchesOrder({ size: bytes.length, hash }, blob))) throw new Error('die passenden Bytes wurden abgelehnt');
      if (await matchesOrder({ size: bytes.length, hash: '0'.repeat(64) }, blob)) throw new Error('Bytes mit fremder Prüfsumme gingen durch');
      if (await matchesOrder({}, blob)) throw new Error('ein Auftrag ohne Größe und Prüfsumme ging durch');
    });
    const t = getNestByteTransport();
    if (!t.isRunning() || !t.hasReachableOwnDevice()) return;
    await ctx.step('ask', async () => {
      const made = `cm-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const got = await t.fetchHeldMediaBlob(made);
      if (got) throw new Error('ein eigenes Gerät lieferte Bytes für ein erfundenes Medium');
      if (await getChatMediaBlob(made)) throw new Error('hier liegt etwas unter dem erfundenen Medium');
    });
  },
});
