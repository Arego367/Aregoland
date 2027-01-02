import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7383 (card 0 0.1.33): no tick beside menu words that say the opposite of what
 * is switched on (menu-tick-check.ts), on the real own cloud with a made-up
 * folder, gone again at the end.
 */
export default scenarioOf({
  id: 'connection.menu-tick',
  texts: {
    title: 'Kein Häkchen neben einem Menüeintrag, der das Gegenteil sagt',
    steps: {
      bookmark: 'Wolke: „Lesezeichen-Modus ausschalten“ steht ohne Häkchen',
      filter: 'Wolke, im Ordner: „Alle Dateien anzeigen“ steht ohne Häkchen',
      view: 'Wolke, im Ordner: die gewählte Ansicht behält ihr Häkchen',
    },
  },
  timeoutMs: 360_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const { ownTrashOpen, ownTrashTidy } = await import('@/app/lib/testmode/cloud-trash-check');
    const { checkMenuTicks } = await import('@/app/lib/testmode/menu-tick-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    const who = { deviceId: me.deviceId, key: getSigningKey(me) };
    // A call taken meanwhile would put the drawn menus out of reach.
    await withoutCalls(ctx.signal, async () => {
      const own = await ownTrashOpen(who);
      try {
        await checkMenuTicks(ctx.signal, (name, fn) => ctx.step(name, fn));
      } finally {
        await ownTrashTidy(who, own);
      }
    });
  },
});
