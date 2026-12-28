import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7092 (card 10.7): a file of the house cloud is here, its folder's key is not
 * (folder-key-late-check.ts, a made-up house, nothing is sent). `arrives`: a
 * download waits, and the key arriving meanwhile opens the file. `refusal`:
 * without the key it ends with the refusal that has a plain sentence, and an
 * error line never shows an internal code. Two real devices, one offline
 * while the file is laid down, stay by hand (P79).
 */
export default scenarioOf({
  id: 'connection.folder-key-late',
  texts: {
    title: 'Haus-Wolke: Ordner-Schlüssel kommt später',
    steps: {
      arrives: 'Der Schlüssel trifft beim Laden ein, die Datei geht auf',
      refusal: 'Ohne Schlüssel kommt ein klarer Satz, kein interner Code',
    },
  },
  timeoutMs: 40_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/folder-key-late-check');
    try {
      const file = await check.lateKeyOpen(me.deviceId);
      await ctx.step('arrives', () => check.lateKeyArrives(file));
      await ctx.step('refusal', () => check.lateKeyRefusal(ctx.signal, file));
    } finally {
      await check.lateKeyTidy();
    }
  },
});
