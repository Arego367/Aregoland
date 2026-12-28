import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6803 (card 10.16): the trash and the final delete of the cloud, through the
 * app's own functions (cloud-trash-check.ts). `trash`/`restore`/`purge`: a
 * made-up folder with bookmarks in the own cloud (no bytes, no provider),
 * gone again at the end. `no-storage`: in a made-up house whose storage this
 * device does not hold, neither a final delete nor a folder delete nor an
 * accepted request takes a record away. `dialog`: the real house tab says why
 * inside the open dialog. `date` (6877): on both real screens „Lösch-Datum
 * entfernen" takes the stored date away. Deleting real bytes at a provider
 * stays by hand (P3).
 */
export default scenarioOf({
  id: 'connection.cloud-trash',
  texts: {
    title: 'Wolke: Papierkorb und endgültiges Löschen',
    steps: {
      trash: 'Gelöschte Datei steht im Papierkorb',
      restore: 'Wiederhergestellte Datei steht wieder im Ordner',
      date: 'Lösch-Datum lässt sich in beiden Wolken wieder entfernen',
      purge: 'Endgültig gelöscht ist weg, ein Ordner nimmt alles mit',
      'no-storage': 'Ohne den Speicher des Hauses bleibt alles stehen',
      dialog: 'Offenes Fenster sagt, warum nichts gelöscht wurde',
    },
  },
  timeoutMs: 40_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/cloud-trash-check');
    const who = { deviceId: me.deviceId, key: getSigningKey(me) };
    const own = await check.ownTrashOpen(who);
    try {
      await ctx.step('trash', () => check.ownTrashDelete(who, own));
      await ctx.step('restore', () => check.ownTrashRestore(who, own));
      await ctx.step('date', () => check.deleteDateDialog(ctx.signal, who, own));
      await ctx.step('purge', () => check.ownTrashPurge(who, own));
    } finally {
      await check.ownTrashTidy(who, own);
    }
    const house = check.houseTrashOpen(me.deviceId);
    try {
      await ctx.step('no-storage', () => check.houseTrashNoStorage(who, house));
      await ctx.step('dialog', () => check.houseTrashDialog(ctx.signal, who, house));
    } finally {
      check.houseTrashTidy();
    }
  },
});
