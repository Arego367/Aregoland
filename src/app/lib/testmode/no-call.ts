/**
 * 7134: a scenario that opens a window of the app and tries it needs a page
 * without a call. While a call window stands, every window it did not open is
 * out of reach on purpose (6766, `useBehindCover`), a drawn one too. The Mac
 * took a partner's test call twice in that moment, and `calls.ring-over-dialog`
 * went red for it.
 *
 * Waits until no call runs or is due here, then keeps partners off while `run`
 * goes: they read „busy“ and ask again. The scenario's time limit must have room
 * for the wait ({@link NO_CALL_WAIT_MS}).
 */
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';

/** A partner's call may take two minutes from its announcement to its end. */
export const NO_CALL_WAIT_MS = 240_000;

export async function withoutCalls<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  const { houseCall } = getTestBridge();
  const end = Date.now() + NO_CALL_WAIT_MS;
  while (servingPartnerCall() || (houseCall?.now()?.state ?? 'idle') !== 'idle') {
    if (Date.now() > end) throw new Error(`es läuft durchgehend ein anderer Anruf (${NO_CALL_WAIT_MS / 1000} s gewartet)`);
    await new Promise((r) => setTimeout(r, 1_000));
    signal.throwIfAborted();
  }
  setOwnCall('calling', null);
  try {
    return await run();
  } finally {
    setOwnCall(null);
  }
}
