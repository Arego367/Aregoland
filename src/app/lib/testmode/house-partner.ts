/**
 * The partner's half of the house scenario (3511, `house.family`): runs on
 * every test device inside the partner half and answers only a partner that
 * founded the house itself.
 *   * `[Testlauf-Haus] <nonce> <code>` from a partner → the code is looked up
 *     and the join request sent, exactly as the house screen does it
 *     (house-actions.ts); once the house stands here with this device in its
 *     roster (the founder's yes and the house state came), the receipt
 *     `<nonce>`. A refusal is said as `[Testlauf-Spur] <nonce> <why>`.
 *   * `[Testlauf] house.leave <nonce>` from a partner → every test house of
 *     that founder here is left (`startSpaceLeave`) and cleared, then the
 *     receipt `<nonce>`.
 *   * A test house of a partner that its founder closed is cleared here — a
 *     member keeps a dead house until it clears it itself (6.87), and a test
 *     device would otherwise gather one per run.
 * Only houses named as test houses (`isTestHouseName`) are ever touched.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { sendText } from '@/app/lib/testmode/peer';
import { isTestHouseName, receiptText, trailText } from '@/app/lib/testmode/test-text';
import { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } from '@/app/lib/house-actions';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';
import { isSpaceDead } from '@/app/lib/space-death';
import { startSpaceLeave } from '@/app/lib/space-leave-sync';
import { purgeSpaceData } from '@/app/lib/space-purge';
import { ownShareableNameAs } from '@/app/lib/app-helpers';

/** Joins sent and not yet arrived: nonce → the founder and the house. */
const joins = new Map<string, { peer: string; spaceId: string }>();

function say(peer: string, nonce: string, why: string): Promise<void> {
  return sendText(peer, trailText(nonce, why));
}

/** The invitation of `peer`: look the code up and knock, as the house screen does. */
export async function joinOnInvite(peer: string, nonce: string, code: string): Promise<void> {
  const { identity } = getTestBridge();
  const looked = await lookupHouseInvite(code);
  if (!looked.ok) return say(peer, nonce, `Code nicht eingelöst (${looked.reason})`);
  const inv = looked.invite;
  if (inv.founderId !== peer) return say(peer, nonce, 'der Code gehört nicht zu einem Haus des Absenders');
  if (inv.needsGuardian) return say(peer, nonce, 'der Code verlangt die Zustimmung eines Verwalters');
  const auth = tryOwnerAuth(identity);
  if (!auth) return say(peer, nonce, 'dieses Gerät kann nicht unterschreiben');
  const anonymous = inv.joinIdentity === 'none';
  const r = await sendHouseJoin(identity, auth, {
    spaceId: inv.spaceId,
    spaceName: inv.spaceName ?? '',
    founderId: peer,
    user_name: anonymous ? '' : ownShareableNameAs(identity.deviceId),
    name_kind: anonymous ? 'none' : 'displayName',
    inviteCode: inv.inviteCode,
  });
  if (!r.ok) return say(peer, nonce, `Beitrittsanfrage abgelehnt (${r.reason}${r.code ? ` ${r.code}` : ''})`);
  joins.set(nonce, { peer, spaceId: inv.spaceId });
  await reportArrivals();
}

/** A joined house that stands here with this device in its roster → its receipt. */
export async function reportArrivals(): Promise<void> {
  if (!joins.size) return;
  const me = getTestBridge().identity.deviceId;
  const spaces = loadSpaces();
  for (const [nonce, j] of [...joins]) {
    const sp = spaces.find((s) => s.id === j.spaceId);
    if (!sp || !sp.members.some((m) => memberHasDevice(m, me))) continue;
    joins.delete(nonce);
    await sendText(j.peer, receiptText(nonce)).catch(() => { joins.set(nonce, j); });
  }
}

/** `house.leave` from `peer`: leave and clear every test house it founded. */
export async function leaveTestHouses(peer: string, nonce: string): Promise<void> {
  const houses = loadSpaces().filter((s) => s.founderId === peer && isTestHouseName(s.name) && !isSpaceDead(s.id));
  if (!houses.length) return say(peer, nonce, 'kein Testhaus dieses Gründers auf dem Gerät');
  for (const sp of houses) {
    // No fingerprint dialog out of a background run: a touch account says so instead.
    const r = await startSpaceLeave(sp.id, { allowTouch: false });
    if (r !== 'parked') return say(peer, nonce, `Haus verlassen ging nicht (${r})`);
    await purgeSpaceData(sp.id);
  }
  await sendText(peer, receiptText(nonce));
}

/** Clears the test houses of partners that their founder closed. */
export async function clearClosedTestHouses(partnerIds: ReadonlySet<string>): Promise<void> {
  for (const sp of loadSpaces()) {
    if (!isSpaceDead(sp.id) || !isTestHouseName(sp.name) || !partnerIds.has(sp.founderId)) continue;
    await purgeSpaceData(sp.id).catch(() => {});
  }
}
