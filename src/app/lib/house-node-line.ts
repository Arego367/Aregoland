/**
 * 5645a, 5530ac — THE NODE'S OWN FRAMES ON THE HOUSE LINE (card 6.73).
 *
 * The house's node is one end of these kinds: what a member hands the node (a
 * sealed Wünsche or page packet, a 1:1 Olm message) and what the node hands a
 * member (`node_wishes`, `node_olm_from`, `node_report`, and the posts a channel
 * missed as `space-chat-backfill`). They go on the line between the two
 * (`house-line.ts`; the node's side: `daemon/house-node-line.js`) and nowhere
 * else — our server sees none of them (5530ac):
 *
 *  - {@link sendPacketToNode} / {@link sendOlmToNode}: only to the node at the
 *    other end of the line, and an Olm message only as the identity the line
 *    logged in as (the node takes the line's device as the sender). A further
 *    node of the house gets nothing from here.
 *  - The node's frames are stamped with the node of THAT line, never with what
 *    the frame names. The line is the node's own door at the address it signed
 *    into the house record (5567); what each opener checks after it (the grant,
 *    the bundle, the founder) is unchanged.
 *  - The backfill needs nothing here: it arrives as a room frame of the
 *    channel's line (`house-rooms.ts`).
 */
import { houseLineDevice, houseLineNode, onHouseLineFrame, sendPacedOnHouseLine, whenHouseLine, type HouseLineFrame } from '@/app/lib/house-line';

/** The frames of the node that this module hands on. */
const FROM_NODE = new Set(['node_wishes', 'node_olm_from', 'node_report']);
/** The node drops a larger packet or Olm body without a word (`PACKET_MAX_BYTES`, `OLM_MAX_BYTES`). */
const TO_NODE_MAX = 1_048_576;

const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/** Is this device's line to node `nodeId` open (waits for one on its way)? With `as`: logged in as that own device? */
export async function lineLeadsTo(spaceId: string, nodeId: string, as?: string): Promise<boolean> {
  if (!spaceId || !nodeId || !(await whenHouseLine(spaceId)) || houseLineNode(spaceId) !== nodeId) return false;
  return as === undefined || idHex(houseLineDevice(spaceId)) === idHex(as);
}

/** A sealed packet for node `nodeId`: the Wünsche or the public page. True when it went. */
export async function sendPacketToNode(spaceId: string, nodeId: string, enc: string, kind: 'wishes' | 'site'): Promise<boolean> {
  if (!enc || enc.length > TO_NODE_MAX || !(await lineLeadsTo(spaceId, nodeId))) return false;
  return sendPacedOnHouseLine(spaceId, JSON.stringify({ type: 'node_send', space_id: spaceId, node_id: nodeId, enc, kind }));
}

/**
 * One Olm message of the own device `myDeviceId` to node `nodeId`, with the key
 * and bundle the node learns a new sender by. True when it went.
 */
export async function sendOlmToNode(
  spaceId: string, nodeId: string, myDeviceId: string, sealed: { type: unknown; body: unknown },
  sender: { publicKeyJwk?: unknown; bundle?: unknown } = {},
): Promise<boolean> {
  if ((sealed.type !== 0 && sealed.type !== 1) || typeof sealed.body !== 'string' || sealed.body.length > TO_NODE_MAX) return false;
  if (!(await lineLeadsTo(spaceId, nodeId, myDeviceId))) return false;
  const frame: HouseLineFrame = { type: 'node_olm', space_id: spaceId, node_id: nodeId, olm_message: { type: sealed.type, body: sealed.body } };
  if (sender.publicKeyJwk && typeof sender.publicKeyJwk === 'object') frame.sender_public_key_jwk = sender.publicKeyJwk;
  if (sender.bundle && typeof sender.bundle === 'object') frame.sender_bundle = sender.bundle;
  return sendPacedOnHouseLine(spaceId, JSON.stringify(frame));
}

/** Hands a node frame to its opener. */
async function apply(frame: Record<string, unknown>): Promise<void> {
  if (frame.type === 'node_wishes') {
    const m = await import('@/app/lib/space-wishes');
    await m.applyIncomingNodeWishes(frame);
  } else if (frame.type === 'node_olm_from') {
    const m = await import('@/app/lib/node-member-line');
    await m.applyIncomingNodeOlm(frame);
  } else if (frame.type === 'node_report') {
    const m = await import('@/app/lib/page-reports');
    await m.applyIncomingPageReport(frame);
  }
}

/** The frame as its opener reads it, from what the node's line brought (null: not taken). */
export function nodeFrameFromLine(spaceId: string, nodeId: string, frame: HouseLineFrame): Record<string, unknown> | null {
  if (typeof frame.type !== 'string' || !FROM_NODE.has(frame.type) || frame.space_id !== spaceId || !nodeId) return null;
  if (frame.type === 'node_olm_from') {
    const m = frame.olm_message as { type?: unknown; body?: unknown } | null | undefined;
    if (!m || typeof m !== 'object' || typeof frame.target_device_id !== 'string') return null;
    return { type: 'node_olm_from', space_id: spaceId, node_id: nodeId, target_device_id: frame.target_device_id, olm_message: { type: m.type, body: m.body } };
  }
  if (typeof frame.enc !== 'string' || !frame.enc) return null;
  return { type: frame.type, space_id: spaceId, node_id: nodeId, enc: frame.enc };
}

let wired = false;

/** Hears the node's own frames on every house line (once; the inbox listener calls it). */
export function wireHouseNodeLine(): void {
  if (wired) return;
  wired = true;
  onHouseLineFrame((spaceId, frame, nodeId) => {
    const msg = nodeFrameFromLine(spaceId, nodeId, frame);
    if (!msg) return;
    void apply(msg).catch(() => {});
  });
}
