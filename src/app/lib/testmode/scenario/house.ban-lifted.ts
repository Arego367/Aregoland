import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { shortId } from '@/app/lib/diagnostics';
import { HOUSE_DOORS_CHANGED } from '@/app/lib/house-closed';
import { closeGuestLine, HOUSE_LINE_LIFT_MS, houseLineStates, openGuestLine } from '@/app/lib/house-line';

/**
 * 7197aw (card 6 6.73): a house's server that refuses this person because of a
 * ban is asked again after growing waits. Our server says at once that a ban of
 * the house was set or lifted, and the line dials then. A stand-in answers for
 * the made-up house's address: „banned" until the ban is lifted, then it opens.
 *  - `other`: word of another house lets the line wait on;
 *  - `lifted`: word of this house opens the line within seconds, before its
 *    own wait is over.
 * The address exists nowhere; nothing leaves the device.
 */
const DOOR = 'wss://testlauf.invalid/haus';
/** After the third refusal in a row the line waits eight seconds. */
const REFUSALS = 3;

export default scenarioOf({
  id: 'house.ban-lifted',
  texts: {
    title: 'Nach dem Aufheben einer Haus-Sperre steht die Leitung gleich wieder',
    steps: {
      other: 'Eine Meldung über ein anderes Haus ändert nichts',
      lifted: 'Die Meldung über dieses Haus verbindet sofort',
    },
  },
  timeoutMs: 40_000,
  async run(ctx) {
    const me = loadIdentity()?.deviceId;
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const house = `testlauf-haus-${crypto.randomUUID()}`;
    let banned = true;
    let dials = 0;
    class StandIn extends EventTarget {
      onopen: (() => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readyState = 1;
      constructor() {
        super();
        dials += 1;
        setTimeout(() => {
          this.onopen?.();
          this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(banned ? { type: 'auth_error', error: 'banned' } : { type: 'auth_ok', space_id: house }) }));
        }, 50);
      }
      send() { /* nobody hears it */ }
      close() { this.readyState = 3; }
    }
    const Real = window.WebSocket;
    const Through = new Proxy(Real, { construct: (target, args) => (String(args[0]) === DOOR ? new StandIn() : Reflect.construct(target, args)) });
    const state = () => houseLineStates().find((l) => l.space === shortId(house))?.state;
    const tell = (space_id: string) => window.dispatchEvent(new CustomEvent(HOUSE_DOORS_CHANGED, { detail: { space_id } }));
    const until = async (what: string, ms: number, there: () => boolean) => {
      const end = Date.now() + ms;
      while (!there()) {
        if (ctx.signal.aborted || Date.now() > end) throw new Error(`${what} (Versuche: ${dials}, Leitung: ${state() ?? 'keine'})`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    window.WebSocket = Through;
    try {
      openGuestLine(house, me, { nodeId: 'testlauf-server', url: DOOR });
      await ctx.step('other', async () => {
        await until('die Leitung wurde nicht dreimal abgewiesen', 15_000, () => dials === REFUSALS && state() === 'refused');
        tell(`${house}-anderes`);
        await new Promise((r) => setTimeout(r, HOUSE_LINE_LIFT_MS[0] + 500));
        if (dials !== REFUSALS) throw new Error('die Leitung wählt wegen eines anderen Hauses');
      });
      await ctx.step('lifted', async () => {
        banned = false;
        tell(house);
        await until('die Leitung steht nach dem Aufheben nicht', HOUSE_LINE_LIFT_MS[0] + 1_500, () => state() === 'open');
      });
    } finally {
      closeGuestLine(house);
      if (window.WebSocket === Through) window.WebSocket = Real;
    }
  },
});
