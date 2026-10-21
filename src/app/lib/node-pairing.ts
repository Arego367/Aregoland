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

/** Mirrors `NODE_RENDEZVOUS_VERSION` in daemon/pairing.js. */
const NODE_RENDEZVOUS_VERSION = "node1";
/** Mirrors `NODE_PAIR_ANCHOR_TYPE` in daemon/pairing.js. */
export const NODE_PAIR_ANCHOR_TYPE = "node_pair_anchor";
const NODE_ANCHOR_VERSION = 1;
const CODE_S_HALF = 6;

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
}

export type NodePairRedeem =
  | { kind: "ok"; info: NodePairInfo }
  /** Unknown, expired, not a node's code, or not 12 characters. */
  | { kind: "invalid" }
  /** The key that answered is not the one Code S names — nothing is proposed. */
  | { kind: "mismatch" };

/** Redeems Code S as typed (12 characters, the second half checked against the node's key). */
export async function redeemNodePairCode(raw: string): Promise<NodePairRedeem> {
  const code = raw.toUpperCase().replace(/[^A-Z2-9]/g, "");
  if (code.length !== 2 * CODE_S_HALF) return { kind: "invalid" };
  const opened = await redeemRendezvousCode(code.slice(0, CODE_S_HALF), NODE_RENDEZVOUS_VERSION);
  if (!opened) return { kind: "invalid" };
  let half: string;
  try {
    half = await nestKeyHalf(opened.publicKeyJwk, code.slice(0, CODE_S_HALF));
  } catch {
    return { kind: "mismatch" };
  }
  if (half !== code.slice(CODE_S_HALF)) return { kind: "mismatch" };
  const { info } = opened;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const token = str(info.token);
  if (info.kind !== "house-node" || !token) return { kind: "invalid" };
  return {
    kind: "ok",
    info: {
      deviceId: opened.deviceId,
      publicKeyJwk: opened.publicKeyJwk,
      token,
      nodeKind: info.node_kind === "traffic" ? "traffic" : "main",
      name: str(info.name),
      host: str(info.host),
      os: str(info.os),
      ts: str(info.ts),
    },
  };
}

/**
 * Sends Code A and the house sealed to the node's key (inbox relay — the
 * server sees ciphertext only and keeps nothing). The node takes the house
 * out of the anchor whose Code A its owner typed.
 */
export async function sendNodePairAnchor(target: NodePairInfo, codeA: string, spaceId: string): Promise<void> {
  const self = loadIdentity();
  if (!self) throw new Error("node_pairing_no_identity");
  const anchor = JSON.stringify({
    v: NODE_ANCHOR_VERSION,
    code_a: codeA,
    space_id: spaceId,
    name: self.displayName || null,
  });
  const sealed = await encryptStringForRecipient(target.deviceId, target.publicKeyJwk, anchor);
  relayToInbox(target.deviceId, { type: NODE_PAIR_ANCHOR_TYPE, sealed, from: self.deviceId });
}

/** Is `node` the one with this key? (`public_key` is the JWK as JSON.) */
export function nodeHasKey(node: Pick<SpaceNode, "public_key">, publicKeyJwk: JsonWebKey): boolean {
  try {
    const k = JSON.parse(node.public_key) as JsonWebKey;
    return !!k.x && k.x === publicKeyJwk.x && k.y === publicKeyJwk.y;
  } catch {
    return false;
  }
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
    const found = list?.find((n) => n.status === "active" && nodeHasKey(n, publicKeyJwk));
    if (found) return found;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}
