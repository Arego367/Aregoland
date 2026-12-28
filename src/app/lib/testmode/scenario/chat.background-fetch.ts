import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { sendingSignOf } from '@/app/components/SendingSign';
import type { SendingState } from '@/app/lib/sending-state';
import { lastNestWakeTake, lastWakeDelivery } from '@/app/lib/wake-marks';

/**
 * 4892ag (card 4.132, 0.1.68): the background fetch, as far as one device can
 * show it. The sender's sign rule: nothing by default, the no-network sign only
 * while it waits offline, the X when not delivered. Then a wake-up as the shell
 * hands it in (the same window event FCM/APNs end in) must reach the page's
 * handler, and a message wake-up must ask the Nest for its mail. The shell half
 * (the Android thaw and short foreground service, the iPhone background push)
 * is not in reach of a page; it is proven on the phones (card 4 P120). Nothing
 * is sent: the wake-ups carry no room, so nobody is woken back.
 */
export default scenarioOf({
  id: 'chat.background-fetch',
  texts: {
    title: 'Nachricht im Hintergrund abholen',
    steps: {
      sign: 'Ohne Annahme unterwegs steht kein Haken, nur ein Fehler',
      wake: 'Ein Weckruf erreicht die Seite',
      nest: 'Ein Weckruf holt die Post aus der Box',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    await ctx.step('sign', async () => {
      const cases: Array<[SendingState | null, boolean, string | null]> = [
        ['in-delivery', false, null], ['delivered', false, null], [null, false, null], ['delivered', true, null],
        ['in-delivery', true, 'offline'], ['not-delivered', false, 'not-delivered'], ['not-delivered', true, 'not-delivered'],
      ];
      for (const [state, offline, want] of cases) {
        const got = sendingSignOf(state, offline);
        if (got !== want) throw new Error(`Zustand ${state ?? 'unbekannt'}${offline ? ' offline' : ''}: Zeichen ${got ?? 'keins'}, erwartet ${want ?? 'keins'}`);
      }
    });
    const wake = (kind: string) => window.dispatchEvent(new CustomEvent('aregolandnative:push-wakeup', { detail: { _t: 'wakeup', kind } }));
    const reached = async (kind: string, since: number, ms: number) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !ctx.signal.aborted) {
        const m = lastWakeDelivery();
        if (m && m.kind === kind && m.at >= since) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    };
    await ctx.step('wake', async () => {
      // `deliver` has the short beat (3 s): a second try after it covers a real back-wake a moment ago.
      for (let i = 0; i < 2; i++) {
        const since = Date.now();
        wake('deliver');
        if (await reached('deliver', since, 3_500)) return;
      }
      throw new Error('der Weckruf kam nicht beim Hörer der Seite an (aregolandnative:push-wakeup)');
    });
    await ctx.step('nest', async () => {
      // a message wake-up has the 15 s beat: a real one a moment ago may hold it once.
      for (let i = 0; i < 2; i++) {
        const since = Date.now();
        wake('message');
        if (await reached('message', since, 3_000)) {
          const until = Date.now() + 5_000;
          while (Date.now() < until && !ctx.signal.aborted) {
            const n = lastNestWakeTake();
            if (n && n.at >= since) return;
            await new Promise((r) => setTimeout(r, 250));
          }
          throw new Error('der Nachrichten-Weckruf fragte die Box nicht nach ihrer Post');
        }
        await new Promise((r) => setTimeout(r, 15_500));
      }
      throw new Error('der Nachrichten-Weckruf kam nicht beim Hörer der Seite an');
    });
  },
});
