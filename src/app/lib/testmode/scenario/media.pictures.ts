import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { hasReceipt, newNonce, partnerContact, pictureArrivalNote, RECEIPT_RELOAD_WAIT_MS, sendTestPicture, testFileName, waitForReceipt } from '@/app/lib/testmode/peer';

/** 4080: the first wait for all three receipts; a reloading partner gets RECEIPT_RELOAD_WAIT_MS more. */
const PICTURES_WAIT_MS = 180_000;

const PICTURES_WHAT = 'nicht alle Bilder bestätigt';

/**
 * 3522: several pictures in one pick — each its own message, all started
 * together on the same line (as `handleFileSelect` does), each one arrived.
 */
export default scenarioOf({
  id: 'media.pictures',
  timeoutMs: 30_000 + PICTURES_WAIT_MS + RECEIPT_RELOAD_WAIT_MS,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonces = [newNonce(), newNonce(), newNonce()];
    const names = nonces.map((n) => testFileName('media.pictures', n));
    await ctx.step('send', () => Promise.all(names.map((name) => sendTestPicture(p.deviceId, name))));
    await ctx.step('receipt', async () => {
      try {
        await waitForReceipt(p, nonces, ctx.signal, PICTURES_WHAT, PICTURES_WAIT_MS);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        const got = nonces.filter((n) => hasReceipt(p.deviceId, n)).length;
        const text = err instanceof Error ? err.message : String(err);
        const tail = text.startsWith(PICTURES_WHAT) ? text.slice(PICTURES_WHAT.length) : ` (${text})`;
        throw new Error(`${p.role} hat ${got} von ${nonces.length} Bildern bestätigt${tail}${await pictureArrivalNote(p.deviceId, names)}`);
      }
    });
  },
});
