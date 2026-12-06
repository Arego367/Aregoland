/**
 * 4014az — the child's half of `family.guardian-relay` (card 4 4.38, the
 * sealed child→guardian bridge): runs inside the partner half
 * (partner-half.ts) on every test device and acts only for a partner that is
 * one of this device's guardian devices.
 *
 *   `[Testlauf] family.guardian-relay <nonce>` from a guardian device → one
 *   report goes the way every report of a child goes (`sendGuardianRelay`:
 *   queued, sealed for every known guardian device, `guardian_relay` to the
 *   server, `child_guardian_relay` to the guardian), and this side waits until
 *   a guardian device has acknowledged it (`currentGuardianRelay` → reached,
 *   or the entry ended because every device did). Then the receipt `<nonce>`.
 *   Anything else is said as `[Testlauf-Spur] <nonce> <why>`.
 *
 * WHICH report: the withdrawal of a group wish (`group_create_withdrawn`) for
 * a request id no wish ever had (`tm-relay-<nonce>`). It is a real kind of the
 * bridge, kept in the child's queue until acknowledged (core `gone`: it ends
 * with the receipts), and the guardian files it — taking out a row that does
 * not exist — and acknowledges it. Nothing appears on either screen, no toast,
 * no push beyond the bridge's own wake-up. A stranger request or a group wish
 * would leave a card at the guardian's for a person to answer.
 */

import { isMyGuardianDevice } from '@/app/lib/share-consent';
import { sendGroupCreateWithdrawal } from '@/app/lib/parent-inbox-group-creates';
import { currentGuardianRelay } from '@/app/lib/guardian-relay-outbox';
import { receiptText, sendText, waitFor } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';

export const GUARDIAN_RELAY_SCENARIO = 'family.guardian-relay';
/** How long the child waits for a guardian device's receipt; the host waits a little longer. */
export const GUARDIAN_RELAY_ACK_WAIT_MS = 120_000;

/** The request id of the test withdrawal — never one a real wish carries (those are random hex). */
export function testRelayRequestId(nonce: string): string {
  return `tm-relay-${nonce}`;
}

/** `family.guardian-relay` from `peer`: one report over the bridge, answered once a guardian device acknowledged it. */
export async function relayToGuardian(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  if (!isMyGuardianDevice(peer)) return say('der Absender ist kein Verwalter-Gerät dieses Kindes');
  const requestId = testRelayRequestId(nonce);
  if (!sendGroupCreateWithdrawal(requestId)) {
    return say('die Meldung kam nicht in die Warteschlange (Stufe 12 oder höher, oder der Speicher nahm sie nicht)');
  }
  const payload = { t: 'group_create_withdrawn', request_id: requestId };
  const acked = () => {
    const now = currentGuardianRelay(payload);
    return now === null || now.reached;
  };
  try {
    await waitFor(acked, [], GUARDIAN_RELAY_ACK_WAIT_MS, new AbortController().signal, 'kein Verwalter-Gerät hat die Meldung quittiert');
  } catch (err) {
    return say(err instanceof Error ? err.message : String(err));
  }
  await sendText(peer, receiptText(nonce));
}
