/**
 * 5530y — THE HOUSE'S NODE FROM THE NODE LIST (card 6.73, plan 4724p/x piece 8).
 *
 * A member's app dials the house's node only with two things in hand: the
 * founder's grant (it says which node reads the house) and the node's address.
 * The grant travels in the house state — but after the cut the house state
 * itself comes over that very node. Two people stood outside:
 *  - a newcomer after the founder's own yes: the join answer names a node only
 *    when the NODE answered (3510do), so the house laid down here had none;
 *  - a member whose house got a new node while they were away: the grant they
 *    hold names the old one.
 *
 * Our server's node list carries each node's grant as the founder signed it
 * (3510eo). {@link adoptListedGrants} takes it from there — never on the
 * server's word: only signed by the founder this device knows for the house
 * and newer than what it holds (`verifyIncomingNodeGrants`, the gate of the
 * house sync). Then the node's address is kept (`keepHouseLines`).
 */
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { combineNodeGrants, verifyIncomingNodeGrants } from '@/app/lib/node-grant';
import { houseNodeReaders, keepHouseLines, nodeListFor } from '@/app/lib/node-sender-keys';
import { isSpaceDead } from '@/app/lib/space-death';
import { loadSpaces, saveSpaces } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { logDiag, shortId } from '@/app/lib/diagnostics';

/**
 * Reads the house's node list and takes the grants this device lacks.
 * `unread`: the list could not be read (try again soon); `none`: nothing new
 * in it; `adopted`: the house names its node now.
 */
export async function adoptListedGrants(spaceId: string, fresh: boolean): Promise<'unread' | 'none' | 'adopted'> {
  const before = loadSpaces().find((s) => s.id === spaceId);
  const me = hausIdentity(spaceId)?.deviceId;
  if (!before?.founderId || isSpaceDead(spaceId)) return 'none';
  if (!me) return 'unread'; // 5530iz: its identity is not there yet — nothing was asked
  // The founder's own devices sign the grants (node-grant-duty.ts), they adopt
  // none; the list is read all the same: it says whether the house has a server (5530dz).
  if (before.founderId === me) return (await nodeListFor(spaceId, me, fresh)) ? 'none' : 'unread';
  const nodes = await nodeListFor(spaceId, me, fresh);
  if (!nodes) return 'unread';
  const incoming = nodes.filter((n) => n.status === 'active' && n.grant).map((n) => n.grant);
  if (!incoming.length) return 'none';
  const accepted = await verifyIncomingNodeGrants({ spaceId, founderId: before.founderId, local: before.nodeGrants ?? [], incoming });
  if (!accepted.length) return 'none';
  // Read again after the awaits: a house state may have come meanwhile, or another founder.
  const all = loadSpaces();
  const i = all.findIndex((s) => s.id === spaceId);
  if (i < 0 || all[i].founderId !== before.founderId) return 'none';
  all[i] = { ...all[i], nodeGrants: combineNodeGrants(all[i].nodeGrants, accepted, spaceId) };
  if (!saveSpaces(all)) return 'none';
  keepHouseLines(spaceId, nodes);
  logDiag('connection', 'house-line:node-from-list', `house=${shortId(spaceId)} nodes=${houseNodeReaders(all[i]).length}`);
  notifySpacesChanged();
  return 'adopted';
}
