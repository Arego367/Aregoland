import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';

/**
 * 6785: the readable files of the data export (card 2 2.6.7) speak the app's
 * language (export-words-check.ts), read in Greek: `notes` — what is missing or
 * left out, with every reason; `information` — the server's real Art. 15 block
 * of this account: every sentence has its translation, and the German text lies
 * beside it unchanged. A red there names a sentence the server words anew.
 * Nothing is saved.
 */
export default scenarioOf({
  id: 'connection.export-words',
  texts: {
    title: 'Daten-Export in der App-Sprache',
    steps: {
      notes: 'Hinweise zu Fehlendem auf Griechisch',
      information: 'Auskunft übersetzt, deutscher Text daneben',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/export-words-check');
    await ctx.step('notes', () => check.checkNotes(ctx.signal));
    const me = loadIdentity();
    if (me && requiresTouchToSign(me)) { ctx.skip('information', 'the identity needs a touch to sign'); return; }
    await ctx.step('information', () => {
      if (!me) throw new Error('kein Konto auf diesem Gerät');
      return check.checkInformation(ctx.signal, me);
    });
  },
});
