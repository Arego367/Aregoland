/**
 * 3510cy — A MESSAGE FROM THE HOUSE'S NODE (card 6.73).
 *
 * The house's node does house duties of its own — the first house sync to a
 * new member, Welcomes, folder keys, the Wünsche (3510cz, dc, dd, de) — and
 * writes them to member devices over its Olm line (daemon/node-member-line.js).
 * The server passes such a message only from a main house-wide node with an
 * active grant, to a device of the house, as its own frame `node_olm_from`
 * with node and house stamped. Here this device takes it:
 *
 *  - only for a house it holds whose CURRENT grant names that node
 *    (`houseNodeReaders` — active, by the current founder); a grant not held
 *    yet is taken from the server's node list, checked against the founder
 *    (3510gg);
 *  - opened on the Olm store of the identity the frame was meant for, and a
 *    first message only from the identity key the node's bundle carries —
 *    the bundle checked against the grant (`verifyNodeOlmBundle`), never on
 *    the server's word;
 *  - the content names its house; then it goes to the handler of its `kind`
 *    ({@link onNodeMessage}). A kind nobody handles is dropped.
 *
 * A grant withdrawn, a node removed: nothing it sends is opened any more.
 */
import { hausIdentity, ownIdentityForDevice, signalStoreScope } from "@/app/lib/identities/haus-identity";
import { houseNodeReaders, nodeListFor } from "@/app/lib/node-sender-keys";
import { verifyNodeOlmBundle } from "@/app/lib/node-olm-bundle";
import { combineNodeGrants, verifyIncomingNodeGrants } from "@/app/lib/node-grant";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
/*
 * 4017d: the frame's form, the house an opened message names and a house sync's state are the core's (`core/src/cards/house/node_line.rs`, card 6
 * 6.141 part 10c, start module); Olm, the signatures, the sealing, the fetches
 * and the handlers stay here.
 */

/** What a node's message carries once opened. */
export interface NodeMessage {
  kind: string;
  spaceId: string;
  [key: string]: unknown;
}

export type NodeMessageHandler = (msg: NodeMessage, ctx: { spaceId: string; nodeId: string; myDeviceId: string }) => void | Promise<void>;

const handlers = new Map<string, NodeMessageHandler>();

/** The kinds the app itself handles, loaded when one comes (no load-time import across the lib cycle). */
const BUILT_IN: Record<string, () => Promise<NodeMessageHandler>> = {
  // 3510cz: the Wünsche of a node that holds the house state.
  "space-wishes": async () => (await import("@/app/lib/space-wishes")).applyNodeWishesMessage,
  // 3510dd: the node's Welcome into the house's MLS group (it commits while no founder device is on).
  "mls_welcome_from_node": async () => {
    const { takeNodeWelcome } = await import("@/app/lib/node-mls");
    return async (msg, ctx) => { await takeNodeWelcome(msg, ctx); };
  },
  // 3510ef: the house's tasks the node kept while this device was away.
  "room_tasks": async () => {
    const { applyNodeRoomTasks } = await import("@/app/lib/node-room-tasks");
    return async (msg, ctx) => { applyNodeRoomTasks(msg, ctx); };
  },
  // 3510eo: the requests waiting for an admin's decision (only an admin's device gets them).
  "join_requests": async () => {
    const { applyNodeJoinRequests } = await import("@/app/lib/node-join");
    return async (msg, ctx) => { applyNodeJoinRequests(msg, ctx); };
  },
  // 3510de: folder keys of the house cloud the node hands on.
  "folder_keys_from_node": async () => {
    const { applyNodeFolderKeys } = await import("@/app/lib/node-folder-keys");
    return async (msg, ctx) => { await applyNodeFolderKeys(msg, ctx); };
  },
  // 3510ee: an author's channel key the node hands on (the author is away).
  "sender_key_from_node": async () => {
    const { applyNodeSenderKey } = await import("@/app/lib/node-sender-keys");
    return async (msg, ctx) => { await applyNodeSenderKey(msg, ctx); };
  },
  // 3510dm: a house sync from the house's node — the very receive path of a
  // house sync, with the node as its proven sender (admission and authority
  // take a node with an active grant as the founder's side).
  "house_sync": async () => {
    const { houseSyncApplierFor } = await import("@/app/lib/own-house-mirror");
    return (msg, ctx) => {
      const state = houseSyncStateFor(msg, ctx.spaceId);
      if (!state) return;
      houseSyncApplierFor(ctx.myDeviceId)?.(state as never, ctx.spaceId, ctx.nodeId);
    };
  },
};

/** Registers the handler of one kind (one per kind). */
export function onNodeMessage(kind: string, handler: NodeMessageHandler): () => void {
  handlers.set(kind, handler);
  return () => { if (handlers.get(kind) === handler) handlers.delete(kind); };
}

/** Why a frame was not taken — for the smoke test and the diagnosis, never shown. */
export type NodeFrameResult = "taken" | "no_house" | "not_house_node" | "no_identity" | "no_bundle" | "not_opened" | "wrong_house" | "no_handler";

/** What a `node_olm_from` frame names, or `null` when it is no node message (`not_opened`). */
export interface NodeFrameHead {
  spaceId: string;
  nodeId: string;
  target: string;
  type: 0 | 1;
  body: string;
}

export type NodeOlmFrame = { space_id?: unknown; node_id?: unknown; target_device_id?: unknown; olm_message?: unknown };

/** The frame's house, node, addressee and Olm message — each of its own form. */
export function nodeFrameHead(frame: NodeOlmFrame): NodeFrameHead | null {
  return houseRoles<NodeFrameHead | null>("nodeFrameHead", { frame: T(frame) });
}

/** An opened message counts only with a kind and naming this very house. */
export function nodeMessageNamesHouse(inner: unknown, spaceId: string): inner is NodeMessage {
  // Only the two members the rule reads cross (a message may carry a whole list).
  const m = inner && typeof inner === "object" && !Array.isArray(inner)
    ? { kind: (inner as NodeMessage).kind, spaceId: (inner as NodeMessage).spaceId }
    : inner;
  return houseRoles<boolean>("nodeMessageNamesHouse", { inner: T(m), spaceId: T(spaceId) });
}

/** Kind `house_sync`: its state only when it is an object naming this house. */
export function houseSyncStateFor(msg: Record<string, unknown>, spaceId: string): Record<string, unknown> | null {
  const state = msg.state as { space_id?: unknown } | undefined;
  // The core reads the state's form and its house; the whole state never crosses.
  const probe = state && typeof state === "object" && !Array.isArray(state) ? { space_id: state.space_id } : state;
  return houseRoles<unknown>("houseSyncStateFor", { msg: T({ state: probe }), spaceId: T(spaceId) }) ? (state as Record<string, unknown>) : null;
}

/** A `node_olm_from` frame of the server. */
export async function applyIncomingNodeOlm(frame: NodeOlmFrame): Promise<NodeFrameResult> {
  const head = nodeFrameHead(frame);
  if (!head) return "not_opened";
  const { spaceId, nodeId, target } = head;
  const m = { type: head.type, body: head.body };
  const stored = loadSpaces().find((s) => s.id === spaceId);
  if (!stored) return "no_house";
  const me = (target && ownIdentityForDevice(target)) || hausIdentity(spaceId);
  if (!me?.deviceId) return "no_identity";
  // 3510gg: a grant this device does not hold yet — the founder paired the
  // node while it was away, or it laid the house before the grant reached it
  // — comes from the server's node list, where it stands as the founder
  // signed it, and counts only checked against the house's founder and newer
  // than what is held (the same check as on a house sync).
  let space: typeof stored = stored;
  if (!houseNodeReaders(space).includes(nodeId)) {
    const row = (await nodeListFor(spaceId, me.deviceId, true))?.find((n) => n.id === nodeId);
    const fresh = row?.grant && stored.founderId
      ? await verifyIncomingNodeGrants({ spaceId, founderId: stored.founderId, local: stored.nodeGrants ?? [], incoming: [row.grant] })
      : [];
    space = { ...stored, nodeGrants: combineNodeGrants(stored.nodeGrants, fresh, spaceId) };
    if (!houseNodeReaders(space).includes(nodeId)) return "not_house_node";
  }
  let keys: { identityKey: string } | null = null;
  for (const fresh of [false, true]) {
    const row = (await nodeListFor(spaceId, me.deviceId, fresh))?.find((n) => n.id === nodeId);
    keys = row?.olm_bundle ? await verifyNodeOlmBundle(space, row.olm_bundle) : null;
    if (keys) break;
  }
  if (!keys) return "no_bundle";
  let inner: NodeMessage;
  try {
    const { olmDecryptText } = await import("@/app/lib/olm/sessions");
    const text = await olmDecryptText(nodeId, { t: "olm", type: m.type, body: m.body }, signalStoreScope(me.deviceId), keys.identityKey);
    inner = JSON.parse(text) as NodeMessage;
  } catch {
    return "not_opened";
  }
  if (!nodeMessageNamesHouse(inner, spaceId)) return "wrong_house";
  const handler = handlers.get(inner.kind) ?? (Object.hasOwn(BUILT_IN, inner.kind) ? await BUILT_IN[inner.kind]() : undefined);
  if (!handler) return "no_handler";
  await handler(inner, { spaceId, nodeId, myDeviceId: me.deviceId });
  return "taken";
}
