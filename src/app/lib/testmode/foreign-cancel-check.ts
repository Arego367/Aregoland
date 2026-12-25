/**
 * 6751 (card 4.138, P462): a cancel ends only the call it names. On the device
 * a partner's announced call rings on (`calls.reject`), two cancels that are
 * not this call's come in the way the shell hands them over: one for another
 * room, one whose room did not resolve. The banner must ring on through both.
 */
import type { TestCalls } from '@/app/lib/testmode/app-bridge';

const OTHER_ROOM = `${'0'.repeat(24)}:${'1'.repeat(24)}`;
/** The page resolves a push's room asynchronously and draws the banner's end after it. */
const SETTLE_MS = 300;

/** What took the ring away, or null when it rings on. */
export async function foreignCancelEnds(calls: Pick<TestCalls, 'rings'>): Promise<string | null> {
  const room = calls.rings();
  if (!room) return 'es klingelte schon vorher nicht mehr';
  for (const [what, detail] of [
    ['Abbruch eines anderen Anrufs', { _t: 'callcancel', room: OTHER_ROOM }],
    ['Abbruch ohne Raum', { _t: 'callcancel' }],
  ] as const) {
    window.dispatchEvent(new CustomEvent('aregolandnative:push-wakeup', { detail }));
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    if (calls.rings() !== room) return what;
  }
  return null;
}
