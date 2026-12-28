import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getShellInfo, getTauriPushWakeKey } from '@/app/lib/native/bridge';
import { enabledTestKinds, onTestNotificationArrived, sendTestNotification } from '@/app/lib/test-notification';
import { waitFor } from '@/app/lib/testmode/peer';
import { wakeRefusal, emulatorWakeSkip } from '@/app/lib/testmode/scenario-shared';

/**
 * 3407an (card 4.125): Google does not read the kind of a wake-up. The Android
 * shell has its wake key, and a self-test of kind `family` comes back as
 * `family` — which only the sealed form can carry: the clear form an install
 * without a key still gets turns `family` into `message` (`legacyWakeKind`).
 * Other devices wake over web push (encrypted for the push service anyway) or
 * APNs, whose kind the page never sees — they skip.
 */
export default scenarioOf({
  id: 'connection.wake-sealed',
  texts: {
    title: 'Weckruf-Art versiegelt',
    steps: {
      key: 'Weck-Schlüssel der App da',
      send: 'Familien-Weckruf senden',
      arrived: 'Kommt als Familie zurück',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    const shell = getShellInfo();
    if (shell?.platform !== 'android' || !shell.fcmAvailable) return;
    const onEmulator = emulatorWakeSkip();
    if (onEmulator) { for (const step of ['key', 'send', 'arrived']) ctx.skip(step, onEmulator); return; }
    await ctx.step('key', async () => {
      const key = await getTauriPushWakeKey();
      if (!key) throw new Error('die Hülle hat keinen Weck-Schlüssel — die Art des Weckrufs ginge im Klartext an Google');
      if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('der Weck-Schlüssel hat nicht die Form von 32 Bytes base64url');
      if (!enabledTestKinds().some((k) => k.kind === 'family')) throw new Error('Benachrichtigungen für Familie sind auf diesem Gerät aus');
    });
    let arrived: string | null = null;
    const off = onTestNotificationArrived((kind) => { arrived = kind; });
    try {
      await ctx.step('send', async () => {
        const r = await sendTestNotification({ kind: 'family', delayMs: 0 });
        if (!r.ok) {
          throw new Error(await wakeRefusal(r.reason));
        }
      });
      await ctx.step('arrived', async () => {
        await waitFor(() => arrived !== null, [], 60_000, ctx.signal, 'der Weckruf kam nicht zurück aufs Gerät');
        if (arrived === 'message') throw new Error('zurück kam „message“ statt „family“: der Weckruf ging in der alten Klartext-Form, ohne Siegel');
        if (arrived !== 'family') throw new Error(`zurück kam der Typ ${arrived}`);
      });
    } finally {
      off();
    }
  },
});
