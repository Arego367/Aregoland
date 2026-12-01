/**
 * 3510cn — A NODE'S 1:1 KEYS, CHECKED AGAINST THE HOUSE GRANT (card 6.73).
 *
 * A member's own device bundle is self-certifying: the device id is the
 * fingerprint of its key (`verifyPeerBundle`). A node's id is not — it is a
 * random `node-…` handed out at pairing. What binds a node to its key is the
 * founder-signed house grant (3510am, `NodeGrant.node_key_jwk`), and that is
 * the only thing a node's Olm bundle is checked against: the node key must have
 * signed `canonicalNodeOlmBundleString`, and the grant must be the house's
 * current one for that node (`activeNodeGrant` — active, by the current
 * founder). The server hands the bundle on (`GET /space-nodes`, `olm_bundle`);
 * its word counts for nothing here — a bundle it made up, or one of a node
 * without a grant, gives no keys.
 *
 * The node's side: daemon/node-olm.js (it signs the same string).
 */
/*
 * 4017a: the checks run on the core (`core/src/cards/house/node_grants.rs`,
 * card 6 6.141 part 10a, start module) — the grant that holds and the node
 * key's ECDSA check (the WebAuthn hull included) are the core's own.
 */
import { grantHouse, type NodeGrant } from "@/app/lib/node-grant";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

export interface NodeOlmBundle {
  v: 1;
  node_id: string;
  olm: {
    /** Curve25519 identity key of the node's Olm account (vodozemac base64). */
    identityKey: string;
    /** Its current fallback key — sessions open on it. */
    fallbackKey: string;
    /** The node key's signature over `canonicalNodeOlmBundleString`. */
    sig: string;
  };
}

/** What the node key signs (mirror: daemon/node-olm.js, signaling-server/server.js). */
export function canonicalNodeOlmBundleString(nodeId: string, identityKey: string, fallbackKey: string): string {
  return houseRoles<string>("canonicalNodeOlmBundleString", { nodeId: T(nodeId), identityKey: T(identityKey), fallbackKey: T(fallbackKey) });
}

/**
 * The node's Olm keys — only when its bundle is signed by the node key the
 * house's current grant names. Null otherwise (no grant, withdrawn, another
 * key, a broken or foreign bundle).
 */
export async function verifyNodeOlmBundle(
  space: { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] },
  bundle: unknown,
): Promise<{ nodeId: string; identityKey: string; fallbackKey: string } | null> {
  return houseRoles("verifyNodeOlmBundle", { space: grantHouse(space), bundle: T(bundle) });
}

/** 3510cq: what the node key signs for its MLS KeyPackages (mirror: daemon/node-mls.js, server.js). */
export function canonicalNodeMlsKeyPackagesString(nodeId: string, keyPackages: readonly string[]): string {
  return houseRoles<string>("canonicalNodeMlsKeyPackagesString", { nodeId: T(nodeId), keyPackages: T(keyPackages) });
}

/**
 * 3510cq: the node's MLS KeyPackages (for the house's group) — only when the
 * node key the house's current grant names signed exactly this list. The
 * KeyPackage's own credential must name the node too; the caller adds it
 * under that id only. Null otherwise.
 */
export async function verifyNodeMlsKeyPackages(
  space: { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] },
  bundle: unknown,
): Promise<string[] | null> {
  return houseRoles<string[] | null>("verifyNodeMlsKeyPackages", { space: grantHouse(space), bundle: T(bundle) });
}

/** 5567: a node's house line address as a member keeps it. */
export interface HouseLine {
  nodeId: string;
  /** The bare `wss://host[:port]` door of the node (`HOUSE_LINE_URL`). */
  url: string;
}

/** 5567: what the node key signs for its house line address (mirror: daemon/ws-client.js). */
export function canonicalNodeHouseLineString(nodeId: string, url: string): string {
  return houseRoles<string>("canonicalNodeHouseLineString", { nodeId: T(nodeId), url: T(url) });
}

/**
 * 5567 (card 6.73): the house line addresses of the server's node list
 * (`house_line: {url, sig}` per node) — only those the node key of the house's
 * current grant signed, one per node, in the list's order. The server's word
 * counts for nothing: an address it swapped or made up gives no line.
 */
export function verifyNodeHouseLines(
  space: { id: string; founderId?: string; nodeGrants?: readonly NodeGrant[] },
  nodes: unknown,
): HouseLine[] {
  return houseRoles<HouseLine[]>("verifyNodeHouseLines", { space: grantHouse(space), nodes: T(nodes) });
}
