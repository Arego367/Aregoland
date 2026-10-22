/**
 * 3510am — THE HOUSE GRANT FOR A NODE („Haus-Vollmacht"), cards 6.73.
 *
 * Aras (3510t): a node works for the founder FOR THIS ONE HOUSE ONLY — a grant
 * per house, not a device of his account; dissolving the house, handing over
 * the founder role and connecting or removing servers stay with the founder,
 * everything else the node may. This module is that grant:
 *
 *  - a founder-signed record per node (`NodeGrant`), signed with the
 *    founder's account key like every founder record (FSK grant, folder
 *    policies): it names the house, the node and the node's public key, and
 *    whether it holds (`active`); a newer record with `active: false` takes it
 *    back. It travels in the house state (`Space.nodeGrants`) and every
 *    member checks it through the account-key chain against the house's
 *    founder ({@link verifyNodeGrant}) — what a node signs counts for a member
 *    only through such a grant (the pieces after this one read
 *    {@link activeNodeGrant});
 *  - the server keeps the newest grant per node (`/space-node/grant`) and
 *    counts a node holding one as the founder on that house's routes, except
 *    the founder's own ones (server.js `vollmachtKnoten`).
 *
 * Who gets one: a MAIN node for the WHOLE house (`kind: 'main'`, no scoped
 * rooms) — a traffic node passes sealed traffic only, a room node serves its
 * rooms. The device acting for the founder issues and takes back grants by
 * itself ({@link maintainNodeGrants}): a node an admin paired gets its grant
 * the next time a founder device is on; a node removed loses it.
 */
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { founderSiblingPersona } from "@/app/lib/founder-signing";
import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";
import type { SpaceNode } from "@/app/lib/space-nodes";

/** Same clock-skew tolerance as the other founder-signed house data. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
/** A house has few servers; this caps what a sync can make a member check. */
export const MAX_NODE_GRANTS = 32;

export interface NodeGrant {
  v: 1;
  space_id: string;
  node_id: string;
  /** The node's public key (P-256, no private part) — what its signatures are checked against. */
  node_key_jwk: { kty: "EC"; crv: "P-256"; x: string; y: string };
  /** The grant holds; `false` = taken back. */
  active: boolean;
  /** Signing time (ms) — LWW anchor per node and part of the signature. */
  issued_at: number;
  founder_id: string;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

export function isNodeId(v: unknown): v is string {
  return typeof v === "string" && /^node-[A-Za-z0-9_-]{8,64}$/.test(v);
}

/** The public P-256 key in its canonical form, or null (a private part is refused). */
export function publicNodeKey(v: unknown): NodeGrant["node_key_jwk"] | null {
  if (!v || typeof v !== "object") return null;
  const k = v as Record<string, unknown>;
  if (k.kty !== "EC" || k.crv !== "P-256" || "d" in k) return null;
  if (typeof k.x !== "string" || typeof k.y !== "string" || !k.x || !k.y || k.x.length > 64 || k.y.length > 64) return null;
  return { kty: "EC", crv: "P-256", x: k.x, y: k.y };
}

/** The signed string. JSON form, so no field can shift into another. */
export function nodeGrantCanonical(
  g: Pick<NodeGrant, "space_id" | "node_id" | "founder_id" | "issued_at" | "active" | "node_key_jwk">,
): string {
  return `space-node-grant|${JSON.stringify([g.space_id, g.node_id, g.founder_id, g.issued_at, g.active, g.node_key_jwk.x, g.node_key_jwk.y])}`;
}

/**
 * Founder path: signs a grant (or its withdrawal) for one node — on the
 * founder device itself or AS it on one of its siblings (3510aw). `null` when
 * this device may not, the key is unusable or there is no account-key
 * certificate (touch-free by default).
 */
export async function createNodeGrant(args: {
  spaceId: string;
  founderId: string;
  nodeId: string;
  nodeKeyJwk: unknown;
  active: boolean;
  previousIssuedAt?: number;
  issuedAt?: number;
  allowTouch?: boolean;
}): Promise<NodeGrant | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.founderId || !isNodeId(args.nodeId)) return null;
  const key = publicNodeKey(args.nodeKeyJwk);
  if (!key) return null;
  const viaSibling = identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (identity.deviceId !== args.founderId && !viaSibling) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const now = typeof args.issuedAt === "number" ? args.issuedAt : Date.now();
  const prev = typeof args.previousIssuedAt === "number" && Number.isFinite(args.previousIssuedAt) ? args.previousIssuedAt : 0;
  const base = {
    space_id: args.spaceId,
    node_id: args.nodeId,
    founder_id: args.founderId,
    issued_at: Math.max(now, prev + 1),
    active: args.active,
    node_key_jwk: key,
  };
  const account_signature = await signWithAccountKey(nodeGrantCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
  };
}

function grantShapeOk(g: unknown, spaceId: string): g is NodeGrant {
  const x = g as NodeGrant | null;
  return !!x && typeof x === "object" && x.v === 1 && x.space_id === spaceId && isNodeId(x.node_id)
    && typeof x.active === "boolean" && typeof x.issued_at === "number" && Number.isFinite(x.issued_at)
    && !!publicNodeKey(x.node_key_jwk);
}

/** Receiver check against the RESOLVED founder (never the body's `founderId`). */
export async function verifyNodeGrant(
  grant: NodeGrant | null | undefined,
  expected: { spaceId: string; founderId: string | undefined; now?: number },
): Promise<boolean> {
  const g = grant;
  if (!expected.spaceId || !expected.founderId || !grantShapeOk(g, expected.spaceId)) return false;
  if (g.founder_id !== expected.founderId) return false;
  // Only the canonical key form verifies (no second spelling of the same statement).
  const key = publicNodeKey(g.node_key_jwk)!;
  if (JSON.stringify(key) !== JSON.stringify(g.node_key_jwk)) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (g.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: nodeGrantCanonical(g),
    accountSignature: g.account_signature,
  });
}

/**
 * Receive gate (async, before the write): per node the newest incoming grant,
 * only when strictly newer than the local one for that node (whoever signed
 * it — an earlier founder's grant stays the floor) and verified against the
 * resolved founder. Capped before any crypto.
 */
export async function verifyIncomingNodeGrants(args: {
  spaceId: string;
  founderId: string | undefined;
  local: unknown;
  incoming: unknown;
  now?: number;
}): Promise<NodeGrant[]> {
  if (!args.founderId || !Array.isArray(args.incoming)) return [];
  const floor = new Map<string, number>();
  if (Array.isArray(args.local)) {
    for (const g of args.local) {
      if (grantShapeOk(g, args.spaceId)) floor.set(g.node_id, Math.max(floor.get(g.node_id) ?? -Infinity, g.issued_at));
    }
  }
  const candidates = new Map<string, NodeGrant>();
  for (const g of args.incoming.slice(0, MAX_NODE_GRANTS * 2)) {
    if (!grantShapeOk(g, args.spaceId)) continue;
    const f = floor.get(g.node_id);
    if (f !== undefined && g.issued_at <= f) continue;
    const prev = candidates.get(g.node_id);
    if (!prev || g.issued_at > prev.issued_at) candidates.set(g.node_id, g);
  }
  const out: NodeGrant[] = [];
  for (const g of [...candidates.values()].sort((a, b) => b.issued_at - a.issued_at).slice(0, MAX_NODE_GRANTS)) {
    // 3510ce: never one signed with a retired account key (founder-record-currency.ts).
    if (await signedWithRetiredKey(g)) continue;
    if (await verifyNodeGrant(g, { spaceId: args.spaceId, founderId: args.founderId, now: args.now })) out.push(g);
  }
  return out;
}

/** Write step (pure, on the freshly read local list): newest per node, capped. */
export function combineNodeGrants(local: unknown, accepted: readonly NodeGrant[], spaceId: string): NodeGrant[] {
  const best = new Map<string, NodeGrant>();
  const take = (g: unknown) => {
    if (!grantShapeOk(g, spaceId)) return;
    const prev = best.get(g.node_id);
    if (!prev || g.issued_at > prev.issued_at) best.set(g.node_id, g);
  };
  if (Array.isArray(local)) for (const g of local) take(g);
  for (const g of accepted) take(g);
  return [...best.values()].sort((a, b) => b.issued_at - a.issued_at).slice(0, MAX_NODE_GRANTS);
}

/**
 * The grant that holds for this node NOW — the newest one, active, signed by
 * the house's CURRENT founder (a grant of an earlier founder counts no more
 * after a hand-over). Stored grants were verified on the way in.
 */
export function activeNodeGrant(
  space: { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] },
  nodeId: string,
): NodeGrant | null {
  if (!space.founderId || !isNodeId(nodeId)) return null;
  const g = combineNodeGrants(space.nodeGrants ?? [], [], space.id).find((x) => x.node_id === nodeId);
  return g && g.active && g.founder_id === space.founderId ? g : null;
}

/** Does this node of the server's list get a grant? A main node for the whole house. */
export function nodeWantsGrant(node: Pick<SpaceNode, "status" | "kind" | "scoped_rooms">): boolean {
  return node.status === "active" && (node.kind ?? "main") === "main" && (node.scoped_rooms ?? []).length === 0;
}

/**
 * What the device acting for the founder has to sign for a house, given the
 * server's node list: a grant for every main house-wide node without a
 * holding one for its key, a withdrawal for every holding grant whose node is
 * gone, revoked, or no longer such a node. Pure — {@link maintainNodeGrants}
 * signs and stores.
 */
export function nodeGrantsToSign(
  space: { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] },
  nodes: readonly Pick<SpaceNode, "id" | "status" | "kind" | "scoped_rooms" | "public_key">[],
  /** 3510cd: nodes whose grant was signed with an account key since retired — signed anew. */
  retiredGrantNodeIds: ReadonlySet<string> = new Set(),
): { nodeId: string; nodeKeyJwk: NodeGrant["node_key_jwk"]; active: boolean; previousIssuedAt?: number }[] {
  const out: { nodeId: string; nodeKeyJwk: NodeGrant["node_key_jwk"]; active: boolean; previousIssuedAt?: number }[] = [];
  const current = combineNodeGrants(space.nodeGrants ?? [], [], space.id);
  const byNode = new Map(current.map((g) => [g.node_id, g]));
  const wanted = new Set<string>();
  for (const n of nodes) {
    if (!nodeWantsGrant(n)) continue;
    let key: NodeGrant["node_key_jwk"] | null = null;
    try { key = publicNodeKey(JSON.parse(n.public_key)); } catch { key = null; }
    if (!key) continue;
    wanted.add(n.id);
    const g = byNode.get(n.id);
    const holds = !!g && g.active && g.founder_id === space.founderId && g.node_key_jwk.x === key.x && g.node_key_jwk.y === key.y
      && !retiredGrantNodeIds.has(n.id);
    if (!holds) out.push({ nodeId: n.id, nodeKeyJwk: key, active: true, previousIssuedAt: g?.issued_at });
  }
  for (const g of current) {
    if (g.active && !wanted.has(g.node_id)) {
      out.push({ nodeId: g.node_id, nodeKeyJwk: g.node_key_jwk, active: false, previousIssuedAt: g.issued_at });
    }
  }
  return out;
}
