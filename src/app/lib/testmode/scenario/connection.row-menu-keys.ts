import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7204 (card 0 0.1.33): Enter on a control inside a row does only that
 * (row-menu-keys-check.ts), on the real screens with a made-up folder, gone
 * again at the end. The browser's own click on a real key stays by hand.
 */
export default scenarioOf({
  id: 'connection.row-menu-keys',
  texts: {
    title: 'Enter auf einem Knopf in einer Zeile öffnet nicht auch die Zeile',
    steps: {
      button: 'Wolke: Enter auf dem Menü-Knopf öffnet nur das Menü',
      item: 'Wolke: Enter auf „Umbenennen“ öffnet nur das Fenster',
      remove: 'Erlaubte Kontakte: das Kreuz behält seine Tasten',
    },
  },
  timeoutMs: 360_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const { ownTrashOpen, ownTrashTidy } = await import('@/app/lib/testmode/cloud-trash-check');
    const check = await import('@/app/lib/testmode/row-menu-keys-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    const who = { deviceId: me.deviceId, key: getSigningKey(me) };
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const own = await ownTrashOpen(who);
      try {
        await check.checkCloudRowMenu(ctx.signal, (name, fn) => ctx.step(name, fn));
      } finally {
        await ownTrashTidy(who, own);
      }
      await ctx.step('remove', () => check.checkRemoveInField(ctx.signal));
    });
  },
});
