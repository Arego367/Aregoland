/**
 * 6527n (cards 0.130, 6.73): a role that is no standing one asks its way into the Testhaus.
 *
 * The founder's `house.testhaus` takes in whom its partner list names, and a
 * role asleep (kind2, the Linux app) is not on it: nobody waits for a device
 * that is off. Woken for a check it runs its whole round, and every check that
 * reads the Testhaus was skipped as „not a member“ and counted as fine. So the
 * woken role asks: `[Testlauf] house.testhaus-enter <nonce>` to the founder.
 * The founder waits until its own round is free, takes the asker in as its
 * upkeep does (`testhausTakeInPeer`) and answers with its receipt, or with the
 * reason as a trail text. The place stays when the role sleeps again
 * (`sweepTesthausStrangers` knows the asleep roles).
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { ownTesthaus, pause } from '@/app/lib/testmode/post-block-partner';
import { trailText } from '@/app/lib/testmode/test-text';

export const TESTHAUS_ENTER_SCENARIO = 'house.testhaus-enter';
/** How long the founder waits for its own round to end. */
export const TESTHAUS_ENTER_FREE_MS = 3 * 60_000;
/** The take-in itself: the join request (150 s) and the house's arrival (120 s). */
const TESTHAUS_ENTER_TAKE_MS = 280_000;
/** How long the asker waits for the founder's word: both of the above and the way there and back. */
export const TESTHAUS_ENTER_WAIT_MS = TESTHAUS_ENTER_FREE_MS + TESTHAUS_ENTER_TAKE_MS + 20_000;

/** `house.testhaus-enter` from `peer`: the founder's side, as described above. */
export async function testhausEnterFounder(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const { identity, calls } = getTestBridge();
  if (!ownTesthaus(identity.deviceId)) return say('dieses Gerät gründet kein Testhaus');
  const giveUp = Date.now() + TESTHAUS_ENTER_FREE_MS;
  while (isRoundBusy() || calls.inCall()) {
    if (Date.now() > giveUp) return say(`das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : 'ein eigenes Szenario läuft'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + TESTHAUS_ENTER_TAKE_MS);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TESTHAUS_ENTER_TAKE_MS);
  let why: string | null = null;
  try {
    const { testhausTakeInPeer } = await import('@/app/lib/testmode/scenario-shared');
    await testhausTakeInPeer(peer, ac.signal);
  } catch (err) {
    why = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timer);
    holdForHouseCall(null);
  }
  await (why === null ? sendText(peer, receiptText(nonce)) : say(why));
}
