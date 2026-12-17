/**
 * 5526f (card 6.73, P352–P355) — the founder's half of `house.node-wake`:
 * runs inside the partner half (partner-half.ts) on the Testhaus' founder
 * device.
 *
 *   `[Testlauf] house.node-wake <nonce>` from a member of this device's
 *   standing Testhaus → this side says `[Testlauf-Spur] <nonce>f frei` (the
 *   member steps off the server on it, away.ts), waits
 *   {@link NODE_WAKE_SEND_AT_MS} and then sends that member the house state
 *   the ordinary way (`sendSpaceSyncTo`: our server's `/space-sync` and, beside
 *   it, the house's node line — 5643a). The member is away, so the node's line
 *   misses the envelope and the node wakes it (5526a/b). Then this side answers
 *   with the receipt `<nonce>`; anything that went wrong is said as
 *   `[Testlauf-Spur] <nonce> <why>`.
 *
 * Nothing in the house changes: the state sent is the one the member holds.
 * This device stays on the server; its own round is not held.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { isSpaceDead } from '@/app/lib/space-death';
import { loadSpaces, memberHasDevice, type Space } from '@/app/lib/spaces-domain';
import { sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import { houseLineOpen } from '@/app/lib/house-line';

export const NODE_WAKE_SCENARIO = 'house.node-wake';
/** After „frei": the member is away this long. */
export const NODE_WAKE_AWAY_MS = 35_000;
/** After „frei": the founder sends the house state at this moment (the member's sockets are closed by then). */
export const NODE_WAKE_SEND_AT_MS = 8_000;

/** The nonce of the founder's „frei" (its own trail, so the final answer stays apart). */
export function nodeWakeReadyNonce(nonce: string): string {
  return `${nonce}f`;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** This device's standing Testhaus (as catalog.ts `standingTesthaus`). */
function ownTesthaus(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.founderId === founderId && s.name === 'Testhaus' && !isSpaceDead(s.id));
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

/** `house.node-wake` from `peer`: the founder's side, as described above. */
export async function nodeWakeFounder(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const { identity } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say('dieses Gerät gründet kein Testhaus');
  const row = sp.members.find((m) => memberHasDevice(m, peer));
  if (!row) return say('der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  if (!houseLineOpen(sp.id)) return say('die Hausleitung des Gründers zum Knoten steht nicht offen — der Hausstand ginge nicht über den Knoten');
  await sendText(peer, trailText(nodeWakeReadyNonce(nonce), 'frei'));
  const readyAt = Date.now();
  await pause(readyAt + NODE_WAKE_SEND_AT_MS - Date.now());
  const fresh = loadSpaces().find((s) => s.id === sp.id) ?? sp;
  await sendSpaceSyncTo(row.deviceId, fresh);
  await sendText(peer, receiptText(nonce));
}
