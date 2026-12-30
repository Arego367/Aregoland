/**
 * 3510co — THE HOUSE'S NODE READS ITS CHANNELS (card 6.73).
 *
 * A main node for the whole house works for the founder in this one house and
 * can read everything in it (Aras Q355, privacy §7). So it counts among the
 * readers of EVERY channel of the house — restricted ones too — for as long as
 * the house's current founder-signed grant for it holds (`activeNodeGrant`;
 * only a main, house-wide node ever gets one, `nodeWantsGrant`). The sender-key
 * distribution (sender-key-distribution.ts) then hands it each member's
 * channel key like any reader device, and the 3510cf rule turns every key the
 * node held over the moment its grant goes (withdrawn, node removed).
 *
 * The way to it: the node's Olm keys from its bundle, checked against the
 * grant (`verifyNodeOlmBundle`, 3510cn), sealed with Olm, posted through
 * `POST /space-node/olm` — the node's line is no member line. The sender's own
 * signed bundle travels along: the node opens a first message only from the
 * key that bundle carries (daemon/node-olm.js).
 */
import { keyShareCopy, keyShareResult } from "@/app/lib/key-share-route";
import { getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { hausSessionToken, ownIdentityForDevice, sessionTokenOfOwnDevice, signalStoreScope } from "@/app/lib/identities/haus-identity";
import { isNodeId, type NodeGrant } from "@/app/lib/node-grant";
import { verifyNodeHouseLines, verifyNodeOlmBundle, type HouseLine } from "@/app/lib/node-olm-bundle";
import { localKeyFamily, readLocalList, storedUnchanged, writeLocalList } from "@/app/lib/local-store";
import { readSpaceNodes, type SpaceNode } from "@/app/lib/space-nodes";
import { loadLocalSignalBundle } from "@/app/lib/signal/local-bundle-mirror";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { grantHouse } from "@/app/lib/node-grant";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
import { copyOlmToHouseLine } from "@/app/lib/house-node-line";
/*
 * 4017d: the house's node readers, the list cache's rule, the proof string, the post's body and answer, the channel-key message and the receive check of a node's channel key are the core's (`core/src/cards/house/node_line.rs`, card 6
 * 6.141 part 10c, start module); Olm, the signatures, the sealing, the fetches
 * and the handlers stay here.
 */

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? "";

type HouseGrants = { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] };

/** The nodes that read this house now: one per active grant of its current founder. */
export function houseNodeReaders(space: HouseGrants | null | undefined): string[] {
  return houseRoles<string[]>("houseNodeReaders", { space: grantHouse(space) });
}

/** {@link houseNodeReaders} for a house by its id, from the stored houses. */
export function houseNodeReadersOf(spaceId: string): string[] {
  return houseNodeReaders(loadSpaces().find((s) => s.id === spaceId));
}

/**
 * 5567 (card 6.73): the house line addresses of a house's nodes, checked
 * against its grants — what the app's line to the node (5524) dials.
 */
const HOUSE_LINES = localKeyFamily("aregoland_house_lines_", {
  stays: "cache",
  why: "Die Adressen der Haus-Leitung der Knoten eines Hauses (wss://…), vom Knotenschlüssel unterschrieben und gegen die Haus-Vollmacht geprüft; entsteht beim nächsten Lesen der Knotenliste neu.",
});

/** The house line addresses this device keeps for a house (empty: none known). */
export function houseLinesOf(spaceId: string): HouseLine[] {
  return readLocalList<HouseLine>(HOUSE_LINES(spaceId));
}

/**
 * 6608: no kept address names a node that reads the house now. Kept addresses
 * of a node that left (its grant revoked, a new node in its place) count as
 * none — else the house never asks the list again and its line stays dark.
 */
export function houseLineMissing(spaceId: string, readers: readonly string[]): boolean {
  return !houseLinesOf(spaceId).some((l) => readers.includes(l.nodeId));
}

/**
 * Keeps the checked addresses of a freshly read node list beside the house;
 * no address left = no key. Only for a house this device holds.
 * 5530w: a list that no longer names a node the house still reads through (our
 * server drops the rows of a closed house) does not take its address — the
 * node may hold the very notice that the house was closed.
 */
export function keepHouseLines(spaceId: string, nodes: readonly SpaceNode[]): HouseLine[] | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return null;
  const readers = houseNodeReaders(space);
  const kept = houseLinesOf(spaceId).filter((l) => readers.includes(l.nodeId) && !nodes.some((n) => n?.id === l.nodeId));
  const lines = [...verifyNodeHouseLines(space, nodes), ...kept];
  const key = HOUSE_LINES(spaceId);
  if (!storedUnchanged(key, JSON.stringify(lines))) writeLocalList(key, lines);
  return lines;
}

// The server's node list (it carries the bundles), per house for a while.
const lists = new Map<string, { at: number; nodes: SpaceNode[] }>();

/** A cached list read at `at` still answers at `now` (ten minutes), unless a fresh one is asked. */
export function nodeListCacheHolds(at: number | undefined, now: number, fresh: boolean): boolean {
  return houseRoles<boolean>("nodeListCacheHolds", { at: T(at), now: T(now), fresh: T(fresh) });
}

export async function nodeListFor(spaceId: string, myDeviceId: string, fresh: boolean): Promise<SpaceNode[] | null> {
  const cached = lists.get(spaceId);
  if (cached && nodeListCacheHolds(cached.at, Date.now(), fresh)) {
    // 6210: a joiner reads the list before it holds the house (its request is
    // sealed for the node, node-join.ts) — no address could be kept then. Once
    // the house is here, the cached list keeps them; else the new member's
    // house line waited for the list to run out (ten minutes).
    if (houseLineMissing(spaceId, houseNodeReadersOf(spaceId))) {
      try { keepHouseLines(spaceId, cached.nodes); } catch { /* the list still answers */ }
    }
    return cached.nodes;
  }
  const identity = ownIdentityForDevice(myDeviceId);
  // A key that asks for a touch never signs in the background (no dialog per
  // house); 5530z: its session token proves it instead (`readSpaceNodes`).
  if (!identity || (requiresTouchToSign(identity) && !sessionTokenOfOwnDevice(myDeviceId))) return null;
  let nodes: SpaceNode[] | null;
  try {
    nodes = await readSpaceNodes(spaceId, myDeviceId, getSigningKey(identity), identity.publicKeyJwk);
  } catch {
    // 3712: the signature failed (a Keystore key on a locked phone) — no answer, not „no node".
    return null;
  }
  if (nodes) {
    lists.set(spaceId, { at: Date.now(), nodes });
    try { keepHouseLines(spaceId, nodes); } catch { /* the list still answers */ }
  }
  return nodes;
}

/** What the sender signs for a message to a node (`space-node-olm|<house>|<me>|<node>|<ts>`). */
export function nodeOlmProofString(spaceId: string, myDeviceId: string, nodeId: string, timestamp: number): string {
  return houseRoles<string>("nodeOlmProofString", { spaceId: T(spaceId), myDeviceId: T(myDeviceId), nodeId: T(nodeId), timestamp: T(timestamp) });
}

/** The body of `POST /space-node/olm`. */
export function nodeOlmPostBody(args: {
  spaceId: string; nodeId: string; myDeviceId: string; sealed: { type: unknown; body: unknown };
  senderBundle: unknown; proof: Record<string, unknown>; senderPublicKeyJwk: unknown;
}): string {
  return houseRoles<string>("nodeOlmPostBody", { args: T(args) });
}

/** The server's answer: `true` only when it put the message on the node's line. */
export function nodeOlmDelivered(data: unknown): boolean {
  return houseRoles<boolean>("nodeOlmDelivered", { data: T(data) });
}

async function proofFor(spaceId: string, myDeviceId: string, nodeId: string): Promise<Record<string, unknown>> {
  try {
    const identity = ownIdentityForDevice(myDeviceId);
    if (!identity || requiresTouchToSign(identity)) return {};
    const timestamp = Date.now();
    const signature = await signData(getSigningKey(identity), nodeOlmProofString(spaceId, myDeviceId, nodeId, timestamp));
    return { signature, timestamp, sender_public_key_jwk: identity.publicKeyJwk };
  } catch {
    return {};
  }
}

/**
 * 3510cu: one sealed message to the house's node over its Olm line — the node
 * must be a reader of the house now and its bundle check out against the
 * grant. `true` only when the server put it on the node's line. Shared by the
 * channel keys (below) and the house state (node-house-state.ts).
 */
export async function sendToNodeOverOlm(args: {
  myDeviceId: string;
  spaceId: string;
  nodeId: string;
  message: Record<string, unknown> & { kind: string };
}): Promise<boolean> {
  if (!isNodeId(args.nodeId)) return false;
  const space = loadSpaces().find((s) => s.id === args.spaceId);
  if (!space || !houseNodeReaders(space).includes(args.nodeId)) return false;
  const identity = ownIdentityForDevice(args.myDeviceId);
  if (!identity) return false;
  let keys: { identityKey: string; fallbackKey: string } | null = null;
  for (const fresh of [false, true]) {
    const row = (await nodeListFor(args.spaceId, args.myDeviceId, fresh))?.find((n) => n.id === args.nodeId);
    keys = row?.olm_bundle ? await verifyNodeOlmBundle(space, row.olm_bundle) : null;
    if (keys) break;
  }
  if (!keys) return false;
  const { olmEncryptText } = await import("@/app/lib/olm/sessions");
  const sealed = await olmEncryptText(args.nodeId, JSON.stringify(args.message), signalStoreScope(args.myDeviceId), keys);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = hausSessionToken(args.spaceId);
  if (token) headers["x-session-token"] = token;
  const body = nodeOlmPostBody({
    spaceId: args.spaceId, nodeId: args.nodeId, myDeviceId: args.myDeviceId, sealed,
    senderBundle: loadLocalSignalBundle(args.myDeviceId), proof: await proofFor(args.spaceId, args.myDeviceId, args.nodeId),
    senderPublicKeyJwk: identity.publicKeyJwk,
  });
  // 5645a: the same Olm message over the house line to that node
  // (house-node-line.ts) — unless the server refused it; the node drops the
  // copy that reaches it second, so it opens once.
  // 5986f: the copy and the outcome follow the core's one rule for both share ways (`key-share-route.ts`).
  let res: Response;
  try {
    res = await fetch(`${BASE}/space-node/olm`, { method: "POST", headers, body });
  } catch {
    // Our server out of reach: the house line alone carries it.
    const copied = keyShareCopy("node") && copyOlmToHouseLine(args.spaceId, args.nodeId, args.myDeviceId, body);
    return keyShareResult({ way: "node", copied }) === "delivered";
  }
  const copied = keyShareCopy("node", res.status) && copyOlmToHouseLine(args.spaceId, args.nodeId, args.myDeviceId, body);
  const serverDelivered = res.ok ? nodeOlmDelivered(await res.json().catch(() => null)) : false;
  return keyShareResult({ way: "node", status: res.status, copied, serverDelivered }) === "delivered";
}

/**
 * Hands my current key of a channel to the house's node. `true` only when the
 * server put it on the node's line. A node without a checked bundle (no grant,
 * not online yet, no list readable) gets nothing — the next reconcile tries.
 */
export function shareSenderKeyToNode(args: {
  myDeviceId: string;
  spaceId: string;
  nodeId: string;
  channelId: string;
  keyBase64: string;
  generatedAt: string;
}): Promise<boolean> {
  return sendToNodeOverOlm({
    myDeviceId: args.myDeviceId, spaceId: args.spaceId, nodeId: args.nodeId,
    message: nodeSenderKeyMessage(args),
  });
}

/** The message that hands my channel key to a node. */
export function nodeSenderKeyMessage(args: { spaceId: string; channelId: string; keyBase64: string; generatedAt: string }): Record<string, unknown> & { kind: string } {
  return houseRoles("nodeSenderKeyMessage", { args: T(args) });
}

/**
 * 3510ee: a channel key the house's node hands on (kind
 * `sender_key_from_node`, node-member-line.ts) — the key of an author whose
 * own answer to this device's ask did not come (the author is away). The
 * node only reached here through the house's current grant; taken only for
 * an author who is a device of the house, never for this device itself, and
 * stored as that author's received key, so the held posts open
 * (`saveReceivedSenderKey` tells the channel line).
 */
/**
 * The receive check of a node's channel key: its form (a channel of at most
 * 200 units, an author, a 32-byte key), never for this device itself, only
 * from a node that reads the house now, only for an author who is a device of
 * the house. `null` = not taken.
 */
export function nodeSenderKeyTaken(
  msg: Record<string, unknown>,
  ctx: { spaceId: string; nodeId: string; myDeviceId: string },
  space: { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[]; members?: readonly { deviceId: string; memberDevices?: unknown }[] } | null | undefined,
): { channelId: string; authorId: string; keyBase64: string } | null {
  // What the core reads of the house: its id, founder, grants and members.
  const house = space && typeof space === "object"
    ? { id: space.id, founderId: space.founderId, nodeGrants: space.nodeGrants, members: space.members }
    : space;
  return houseRoles("nodeSenderKeyTaken", { msg: T(msg), ctx: T(ctx), space: T(house) });
}

export async function applyNodeSenderKey(msg: Record<string, unknown>, ctx: { spaceId: string; nodeId: string; myDeviceId: string }): Promise<boolean> {
  const taken = nodeSenderKeyTaken(msg, ctx, loadSpaces().find((s) => s.id === ctx.spaceId));
  if (!taken) return false;
  const { channelId, authorId, keyBase64 } = taken;
  const { saveReceivedSenderKey } = await import("@/app/lib/sender-keys");
  saveReceivedSenderKey({ senderDeviceId: authorId, channelId, keyBase64, receivedAt: new Date().toISOString() });
  const { forgetSenderKeyAsk } = await import("@/app/lib/sender-key-ask");
  forgetSenderKeyAsk(channelId, authorId);
  return true;
}
