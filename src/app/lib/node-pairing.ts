/**
 * 3510al — PAIRING A HOUSE NODE WITH PROOF BOTH WAYS, app side.
 *
 * The node's side and the reasoning stand at `daemon/pairing.js`. In short:
 * the node shows CODE S (12 characters: a one-time half the server knows and a
 * half from the node's key); the app redeems it (`/code`, the Nest's
 * rendezvous with its own kind `node1`), checks the second half against the
 * key that answered, and opens the info block — kind, name, host and the
 * pairing token, sealed with Code S. The founder (or an admin) accepts, the
 * app proposes the house (`claimSpaceNode`), shows CODE A and sends it with
 * the house sealed to the node's key. The owner types Code A at the node; the
 * node confirms the proposal and only then exists — the app sees it arrive in
 * the house's node list ({@link waitForPairedNode}).
 */
import { loadIdentity } from "@/app/auth/identity";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { redeemRendezvousCode, nestKeyHalf } from "@/app/lib/nest-pairing";
import type { SpaceNode } from "@/app/lib/space-nodes";
import { ownRecord } from "@/app/lib/space-role-signature";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

/*
 * 4017c: Code S as typed, the redeemed info, the anchor, the key check and
 * the paired node are the core's (`core/src/cards/house/node_list.rs`, card 6
 * 6.141 part 10b, start module); the rendezvous, the key half's hash, the
 * sealing and the relay stay here.
 */

/** Mirrors `NODE_RENDEZVOUS_VERSION` in daemon/pairing.js. */
const NODE_RENDEZVOUS_VERSION = "node1";
/** Mirrors `NODE_PAIR_ANCHOR_TYPE` in daemon/pairing.js. */
export const NODE_PAIR_ANCHOR_TYPE = "node_pair_anchor";

/** What a node tells about itself before the founder accepts it. */
export interface NodePairInfo {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  /** Travels only sealed with Code S; the proposal names it. */
  token: string;
  nodeKind: "main" | "traffic";
  name?: string;
  host?: string;
  os?: string;
  ts?: string;
  /** 5527d: the house line address the node will open (`wss://host:port`); none for a traffic node or one without a line. */
  houseLine?: string;
  /** 5527d: the node's outside check of that line; absent = unknown (no answer from our server). */
  reach?: NodeReach;
}

/**
 * 5527d: what our server saw of the node's house line from outside
 * (`POST /house-line-reach`, asked by the node itself while it pairs —
 * `daemon/pairing-reach.js`). Not reachable is a warning, never a refusal
 * (Aras Q756).
 */
export interface NodeReach {
  /** The house line itself answered from outside. */
  reachable: boolean;
  /** The certificate as a browser saw it. */
  tls?: "valid" | "expired" | "wrong_name" | "untrusted" | "none";
  /** Why it was not reached: the name unknown, pointing elsewhere, the port closed, no TLS, another service. */
  reason?: "name_unknown" | "name_elsewhere" | "closed" | "no_tls" | "not_house_line";
  /** The certificate's end (ISO). */
  notAfter?: string;
  /** When the node asked (ISO). */
  at?: string;
}

/**
 * 5527d/f: does the founder get the plain warning for this node? A main node
 * without a house line, or one whose check came back not reached or with a
 * certificate that does not hold. No check is said as unknown, never warned;
 * a traffic node carries no house line.
 */
export function nodeReachWarns(info: Pick<NodePairInfo, "reach" | "houseLine" | "nodeKind">): boolean {
  if (info.nodeKind === "traffic") return false;
  if (!info.houseLine) return true;
  const r = info.reach;
  return !!r && (!r.reachable || r.tls !== "valid");
}

export type NodePairRedeem =
  | { kind: "ok"; info: NodePairInfo }
  /** Unknown, expired, not a node's code, or not 12 characters. */
  | { kind: "invalid" }
  /** The key that answered is not the one Code S names — nothing is proposed. */
  | { kind: "mismatch" };

/** Redeems Code S as typed (12 characters, the second half checked against the node's key). */
export async function redeemNodePairCode(raw: string): Promise<NodePairRedeem> {
  const code = houseRoles<{ code: string; first: string; second: string } | null>("nodePairCode", { raw: T(raw) });
  if (!code) return { kind: "invalid" };
  const opened = await redeemRendezvousCode(code.first, NODE_RENDEZVOUS_VERSION);
  if (!opened) return { kind: "invalid" };
  let half: string;
  try {
    half = await nestKeyHalf(opened.publicKeyJwk, code.first);
  } catch {
    return { kind: "mismatch" };
  }
  return houseRoles<NodePairRedeem>("nodePairRedeemed", { second: T(code.second), half: T(half), opened: T(opened) });
}

/**
 * Sends Code A and the house sealed to the node's key (inbox relay — the
 * server sees ciphertext only and keeps nothing). The node takes the house
 * out of the anchor whose Code A its owner typed.
 */
export async function sendNodePairAnchor(target: NodePairInfo, codeA: string, spaceId: string): Promise<void> {
  const self = loadIdentity();
  if (!self) throw new Error("node_pairing_no_identity");
  const anchor = houseRoles<string>("nodePairAnchor", { codeA: T(codeA), spaceId: T(spaceId), name: T(self.displayName) });
  const sealed = await encryptStringForRecipient(target.deviceId, target.publicKeyJwk, anchor);
  relayToInbox(target.deviceId, { type: NODE_PAIR_ANCHOR_TYPE, sealed, from: self.deviceId });
}

/** Is `node` the one with this key? (`public_key` is the JWK as JSON.) */
export function nodeHasKey(node: Pick<SpaceNode, "public_key">, publicKeyJwk: JsonWebKey): boolean {
  return houseRoles<boolean>("nodeHasKey", { node: T(node), publicKeyJwk: T(publicKeyJwk) });
}

/**
 * Waits until the node with this key stands in the house's list — it does
 * once the node confirmed (Code A typed). `read` returns the list or `null`
 * when it could not be read; `null` from here means it did not arrive in time.
 */
export async function waitForPairedNode(
  read: () => Promise<SpaceNode[] | null>,
  publicKeyJwk: JsonWebKey,
  opts: { timeoutMs?: number; everyMs?: number; cancelled?: () => boolean } = {},
): Promise<SpaceNode | null> {
  const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
  const every = opts.everyMs ?? 2_000;
  while (Date.now() < deadline && !opts.cancelled?.()) {
    const list = await read().catch(() => null);
    const found = list ? ownRecord(houseRoles<SpaceNode | null>("pairedNodeIn", { list: T(list), publicKeyJwk: T(publicKeyJwk) }), list) : null;
    if (found) return found;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}
