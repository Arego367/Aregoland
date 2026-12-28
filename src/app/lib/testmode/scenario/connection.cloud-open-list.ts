import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7093 (card 10.5): the own cloud's real screen stands open while its index
 * changes behind it (cloud-open-list-check.ts, bookmarks in a made-up folder,
 * gone again at the end). `folder`: an arriving file shows without leaving the
 * folder, the marked row stays marked, a deleted file goes. `trash`: the open
 * Papierkorb shows a file deleted behind it. A real house file from another
 * person stays by hand.
 */
export default scenarioOf({
  id: 'connection.cloud-open-list',
  texts: {
    title: 'Wolke: offene Liste zeigt Neues sofort',
    steps: {
      folder: 'Angekommene Datei erscheint im offenen Ordner, gelöschte verschwindet',
      trash: 'Offener Papierkorb zeigt eine eben gelöschte Datei',
    },
  },
  timeoutMs: 40_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const { ownTrashOpen, ownTrashTidy } = await import('@/app/lib/testmode/cloud-trash-check');
    const check = await import('@/app/lib/testmode/cloud-open-list-check');
    const who = { deviceId: me.deviceId, key: getSigningKey(me) };
    const own = await ownTrashOpen(who);
    try {
      await ctx.step('folder', () => check.openFolderFollows(ctx.signal, who, own));
      await ctx.step('trash', () => check.openTrashFollows(ctx.signal, who, own));
    } finally {
      await ownTrashTidy(who, own);
    }
  },
});
