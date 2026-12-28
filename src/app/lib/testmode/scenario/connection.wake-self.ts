import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { enabledTestKinds, onTestNotificationArrived, sendTestNotification } from '@/app/lib/test-notification';
import { waitFor } from '@/app/lib/testmode/peer';
import { wakeRefusal, emulatorWakeSkip } from '@/app/lib/testmode/scenario-shared';

/**
 * 2955iu (cards 2.4.48, 2.4.10, 4.68): the self-test of the notifications,
 * with the message type — the signed `/push/wakeup` to the own device, the
 * server sends it on through the platform push, and it comes back into the
 * page (native shell event or service worker). The app is open, so neither
 * shows a system notification; the arrival listener keeps the toast away.
 */
export default scenarioOf({
  id: 'connection.wake-self',
  texts: {
    title: 'Test-Benachrichtigung ans eigene Gerät',
    steps: {
      enabled: 'Nachrichten-Benachrichtigungen an',
      send: 'Weckruf senden',
      arrived: 'Weckruf kommt zurück',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    const onEmulator = emulatorWakeSkip();
    if (onEmulator) { for (const step of ['enabled', 'send', 'arrived']) ctx.skip(step, onEmulator); return; }
    await ctx.step('enabled', async () => {
      if (!enabledTestKinds().some((k) => k.kind === 'message')) throw new Error('Benachrichtigungen für Nachrichten sind auf diesem Gerät aus');
    });
    let arrived: string | null = null;
    const off = onTestNotificationArrived((kind) => { arrived = kind; });
    try {
      await ctx.step('send', async () => {
        const r = await sendTestNotification({ kind: 'message', delayMs: 0 });
        if (!r.ok) {
          throw new Error(await wakeRefusal(r.reason));
        }
      });
      await ctx.step('arrived', async () => {
        await waitFor(() => arrived !== null, [], 60_000, ctx.signal, 'der Weckruf kam nicht zurück aufs Gerät');
        if (arrived !== 'message') throw new Error(`zurück kam der Typ ${arrived}`);
      });
    } finally {
      off();
    }
  },
});
