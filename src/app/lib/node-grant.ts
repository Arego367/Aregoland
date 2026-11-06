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
/*
 * 4017a: the rules of this file run on the core
 * (`core/src/cards/house/node_grants.rs`, card 6 6.141 part 10a, start
 * module), asked with the same questions as `space-role-signature.ts` — the
 * chain check, a retired account key, this device's signer, the
 * founder-sibling persona, the certificate and the signature (`roleRules`).
 * Where the core answers with one of the caller's own grants, the caller gets
 * that very object back (`ownRecord`).
 */
import { ownRecord, ownRecords, roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";
import type { SpaceNode } from "@/app/lib/space-nodes";

/** A house has few servers; this caps what a sync can make a member check. */
export const MAX_NODE_GRANTS = 32;

type GrantHouse = { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] };

/**
 * What the core reads of a house: its id, founder and grants — not the whole
 * house state on every check (a missing house stays missing, and throws there).
 */
export function grantHouse(space: GrantHouse | null | undefined): string | undefined {
  if (!space || typeof space !== "object") return T(space);
  return T({ id: space.id, founderId: space.founderId, nodeGrants: space.nodeGrants });
}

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
  return houseRoles<boolean>("isNodeId", { v: T(v) });
}

/** The public P-256 key in its canonical form, or null (a private part is refused). */
export function publicNodeKey(v: unknown): NodeGrant["node_key_jwk"] | null {
  return houseRoles<NodeGrant["node_key_jwk"] | null>("publicNodeKey", { v: T(v) });
}

/** The signed string. JSON form, so no field can shift into another. */
export function nodeGrantCanonical(
  g: Pick<NodeGrant, "space_id" | "node_id" | "founder_id" | "issued_at" | "active" | "node_key_jwk">,
): string {
  return houseRoles<string>("nodeGrantCanonical", { g: T(g) });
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
  return houseRolesAsync<NodeGrant | null>("createNodeGrant", { args: T(args) }, roleRules);
}

/**
 * Receiver check against the RESOLVED founder (never the body's `founderId`):
 * the form, the canonical key spelling, five minutes ahead at most, card 2's
 * chain.
 */
export async function verifyNodeGrant(
  grant: NodeGrant | null | undefined,
  expected: { spaceId: string; founderId: string | undefined; now?: number },
): Promise<boolean> {
  return houseRolesAsync<boolean>("verifyNodeGrant", { grant: T(grant), expected: T(expected) }, roleRules);
}

/**
 * Receive gate (async, before the write): per node the newest incoming grant,
 * only when strictly newer than the local one for that node (whoever signed
 * it — an earlier founder's grant stays the floor), never one signed with a
 * retired account key (3510ce), and verified against the resolved founder.
 * Capped before any crypto.
 */
export async function verifyIncomingNodeGrants(args: {
  spaceId: string;
  founderId: string | undefined;
  local: unknown;
  incoming: unknown;
  now?: number;
}): Promise<NodeGrant[]> {
  const out = await houseRolesAsync<NodeGrant[]>("verifyIncomingNodeGrants", { args: T(args) }, roleRules);
  return ownRecords(out, Array.isArray(args.incoming) ? args.incoming : []);
}

/** Write step (pure, on the freshly read local list): newest per node, capped. */
export function combineNodeGrants(local: unknown, accepted: readonly NodeGrant[], spaceId: string): NodeGrant[] {
  const out = houseRoles<NodeGrant[]>("combineNodeGrants", { local: T(local), accepted: T(accepted), spaceId: T(spaceId) });
  return ownRecords(out, [...(Array.isArray(local) ? local : []), ...accepted]);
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
  const out = houseRoles<NodeGrant | null>("activeNodeGrant", { space: grantHouse(space), nodeId: T(nodeId) });
  return ownRecord(out, space?.nodeGrants ?? []);
}

/** Does this node of the server's list get a grant? A main node for the whole house. */
export function nodeWantsGrant(node: Pick<SpaceNode, "status" | "kind" | "scoped_rooms">): boolean {
  return houseRoles<boolean>("nodeWantsGrant", { node: T(node) });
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
  return houseRoles("nodeGrantsToSign", { space: grantHouse(space), nodes: T(nodes), retired: T([...retiredGrantNodeIds]) });
}

/**
 * What the server does not hold of a house's grants (the duty posts these):
 * every newest grant whose stamp differs from the one its node row names, and
 * one the server kept without its signature (3510gs — kept stripped before, a
 * joiner could not check it). A gone node's withdrawal is left out: nothing
 * left to tell.
 */
export function nodeGrantsToPost(
  grants: readonly NodeGrant[],
  nodes: readonly Pick<SpaceNode, "id" | "grant_issued_at" | "grant">[],
): NodeGrant[] {
  return ownRecords(houseRoles<NodeGrant[]>("nodeGrantsToPost", { grants: T(grants), nodes: T(nodes) }), grants);
}
