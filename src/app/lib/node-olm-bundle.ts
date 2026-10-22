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
import { verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { activeNodeGrant, type NodeGrant } from "@/app/lib/node-grant";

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
  return [nodeId, "node-olm-bundle:v1", identityKey, fallbackKey].join(":");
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
  const b = bundle as NodeOlmBundle | null;
  if (!b || typeof b !== "object" || b.v !== 1 || typeof b.node_id !== "string") return null;
  const olm = b.olm;
  if (!olm || typeof olm.identityKey !== "string" || typeof olm.fallbackKey !== "string" || typeof olm.sig !== "string") return null;
  const grant = activeNodeGrant(space, b.node_id);
  if (!grant) return null;
  const ok = await verifyAnyIdentitySignature(
    grant.node_key_jwk,
    olm.sig,
    canonicalNodeOlmBundleString(b.node_id, olm.identityKey, olm.fallbackKey),
  );
  return ok ? { nodeId: b.node_id, identityKey: olm.identityKey, fallbackKey: olm.fallbackKey } : null;
}

/** 3510cq: what the node key signs for its MLS KeyPackages (mirror: daemon/node-mls.js, server.js). */
export function canonicalNodeMlsKeyPackagesString(nodeId: string, keyPackages: readonly string[]): string {
  return [nodeId, "node-mls-keypackages:v1", ...keyPackages].join(":");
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
  const b = bundle as (NodeOlmBundle & { mls?: { keyPackages?: unknown; sig?: unknown } }) | null;
  if (!b || typeof b !== "object" || b.v !== 1 || typeof b.node_id !== "string") return null;
  const m = b.mls;
  if (!m || !Array.isArray(m.keyPackages) || m.keyPackages.length === 0 || typeof m.sig !== "string") return null;
  if (!m.keyPackages.every((k): k is string => typeof k === "string" && k.length > 0)) return null;
  const grant = activeNodeGrant(space, b.node_id);
  if (!grant) return null;
  const ok = await verifyAnyIdentitySignature(grant.node_key_jwk, m.sig, canonicalNodeMlsKeyPackagesString(b.node_id, m.keyPackages));
  return ok ? [...m.keyPackages] : null;
}
