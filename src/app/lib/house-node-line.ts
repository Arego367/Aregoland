/**
 * 5645a — THE NODE'S OWN FRAMES OVER THE HOUSE LINE (card 6.73, plan 4724p/x piece 2e).
 *
 * The house's node is one end of five kinds that still went through our
 * server: what a member hands the node (a sealed Wünsche or page packet,
 * `POST /space-node-send`; a 1:1 Olm message, `POST /space-node/olm`) and what
 * the node hands a member (`node_wishes`, `node_olm_from`, `node_report`, and
 * the posts a channel missed as `space-chat-backfill`). Since 5524a the app
 * holds a line straight to that node (`house-line.ts`); here those frames take
 * it too (the node's side: `daemon/house-node-line.js`):
 *
 *  - {@link copyPacketToHouseLine} / {@link copyOlmToHouseLine}: after the
 *    server's door, the same packet / Olm message on the house line — only to
 *    the node at the other end of it, and an Olm message only as the identity
 *    the line logged in as (the node takes the line's device as the sender).
 *  - The node's `node_wishes`, `node_olm_from` and `node_report` frames from
 *    the line go to the very functions the server's frames reach, stamped with
 *    the node of THAT line (never with what the frame names). The line is the
 *    node's own door at the address it signed into the house record (5567),
 *    so it stands where the server's attestation stands; what each opener
 *    checks after it (the grant, the bundle, the founder) is unchanged.
 *  - The backfill needs nothing here: it arrives as a room frame of the
 *    channel's line (`house-rooms.ts`) and is dropped there when the server's
 *    copy came first.
 *  - DUPLICATES: the same frame usually comes twice, once per way; the copy
 *    over the OTHER way is dropped before it is opened
 *    ({@link nodeFramePasses}) — an Olm message opens once.
 *
 * THE OLD WAY STAYS until the cut: the server's door is asked first and its
 * answer is the caller's. A house without a node line has the server alone.
 *
 * What it keeps: the fingerprints of the last frames, in memory.
 */
import { houseLineNode, onHouseLineFrame, sendOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { TwoWayDedupe } from '@/app/lib/house-rooms';
import { hausIdentity } from '@/app/lib/identities/haus-identity';

/** The frames of the node that this module hands on. */
const FROM_NODE = new Set(['node_wishes', 'node_olm_from', 'node_report']);

const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/**
 * A sealed packet for node `nodeId` (`kind` as at `/space-node-send`) on the
 * house line too, when it is open to that node. True when it went.
 */
export function copyPacketToHouseLine(spaceId: string, nodeId: string, enc: string, kind: 'wishes' | 'site'): boolean {
  if (!spaceId || !nodeId || !enc || houseLineNode(spaceId) !== nodeId) return false;
  return sendOnHouseLine(spaceId, { type: 'node_send', space_id: spaceId, node_id: nodeId, enc, kind });
}

/**
 * The Olm message of a `POST /space-node/olm` body (as written for the server)
 * on the house line too — when it is open to that node and logged in as the
 * sender. True when it went.
 */
export function copyOlmToHouseLine(spaceId: string, nodeId: string, myDeviceId: string, postBody: string): boolean {
  if (!spaceId || !nodeId || houseLineNode(spaceId) !== nodeId) return false;
  if (idHex(hausIdentity(spaceId)?.deviceId) !== idHex(myDeviceId)) return false;
  let body: Record<string, unknown>;
  try { body = JSON.parse(postBody) as Record<string, unknown>; } catch { return false; }
  const m = body?.olm_message as { type?: unknown; body?: unknown } | undefined;
  if (!m || (m.type !== 0 && m.type !== 1) || typeof m.body !== 'string') return false;
  const frame: HouseLineFrame = { type: 'node_olm', space_id: spaceId, node_id: nodeId, olm_message: { type: m.type, body: m.body } };
  if (body.sender_public_key_jwk && typeof body.sender_public_key_jwk === 'object') frame.sender_public_key_jwk = body.sender_public_key_jwk;
  if (body.sender_bundle && typeof body.sender_bundle === 'object') frame.sender_bundle = body.sender_bundle;
  return sendOnHouseLine(spaceId, frame);
}

// Made at first use, as in house-sync-line.ts (import cycles through house-rooms.ts).
let dedupe: TwoWayDedupe | null = null;

/** The key a node frame is known by in both ways (its sealed content), or null. */
function keyOf(msg: { type?: unknown; enc?: unknown; olm_message?: unknown }): string | null {
  if (msg.type === 'node_olm_from') {
    const body = (msg.olm_message as { body?: unknown } | null | undefined)?.body;
    return typeof body === 'string' ? `olm|${body}` : null;
  }
  return typeof msg.enc === 'string' ? `${String(msg.type)}|${msg.enc}` : null;
}

/** True when this copy of a node frame is to be opened (`way`: which way it came). */
export function nodeFramePasses(way: 'server' | 'house', msg: { type?: unknown; enc?: unknown; olm_message?: unknown }): boolean {
  const key = keyOf(msg);
  if (key === null) return true;
  dedupe ??= new TwoWayDedupe();
  return dedupe.pass(way, key);
}

/** Hands a node frame to its opener — the same ones the server's frames reach. */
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

/** The frame the server would have built, from what the node's line brought (null: not taken). */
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
    if (!msg || !nodeFramePasses('house', msg)) return;
    void apply(msg).catch(() => {});
  });
}
