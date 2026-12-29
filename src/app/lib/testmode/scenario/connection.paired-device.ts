import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7180 (cards 2.7.2, 6.100): a house reaches a further own device only when
 * this device holds that device's certificate. The pairing writes a note with
 * THIS device's clock, the certificate comes with the other one's — whatever
 * the two clocks say, the certificate counts (paired-device-check.ts). And it
 * must be this device's own: one left from the account it had before the
 * linking names another device.
 */
export default scenarioOf({
  id: 'connection.paired-device',
  texts: {
    title: 'Neues eigenes Gerät: die Häuser kommen an, auch wenn eine Uhr vorgeht',
    steps: {
      clock: 'Die Angaben des neuen Geräts zählen, obwohl die Uhr hier beim Verbinden vorging',
      answer: 'Kennt ein anderes eigenes Gerät dieses hier nur dem Namen nach, schickt es seine Angaben noch einmal',
      certificate: 'Eine Beglaubigung aus der Zeit vor dem Verbinden zählt nicht, das Gerät stellt eine neue aus',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { checkPairedDevice } = await import('@/app/lib/testmode/paired-device-check');
    for (const step of ['clock', 'answer', 'certificate'] as const) {
      await ctx.step(step, () => checkPairedDevice(step));
    }
  },
});
