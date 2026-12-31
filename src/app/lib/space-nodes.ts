/**
 * Aregoland — Haus-Knoten-Helper (Aufgabe 1217c, Card 6.73 Sub c)
 *
 * Dedizierte Daemon-Identitäten pro Haus. Pairing-Flow ist SSH-Style:
 * Daemon startet, zeigt Token in Konsole → Gründer fügt Token in den
 * Hinzufügen-Dialog der Haus-Einstellungen ein. Die UI ruft `/space-node/claim`,
 * der Server bindet den pending-Knoten an den Space und weckt den wartenden
 * Daemon per WS.
 *
 * Knoten haben kein EUDI-Hash und tauchen nicht in der Geräte-Liste auf.
 *
 * Auth (Aufgabe 1220b, Audit 1218 Befund B): claim + revoke laufen mit
 * `x-aregoland-id`-Header + ECDSA-Signatur des Setzers. Das weist die IDENTITÄT
 * des Setzers nach; dass er zu dem genannten Haus GEHÖRT, prüft der Server seit
 * 1273 zusätzlich — vorher stand die Haus-Kennung dort auf blosse Behauptung,
 * und ein Fremder band seinen Knoten an ein fremdes Haus. Widerrufen darf neben
 * dem Setzer auch der Gründer des Hauses: sonst bliebe ein fremd gesetzter
 * Knoten aus der Zeit davor unentfernbar stehen.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';
import { sessionTokenOfOwnDevice } from '@/app/lib/identities/haus-identity';
import type { NodeOlmBundle } from '@/app/lib/node-olm-bundle';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { copyPacketToHouseLine } from '@/app/lib/house-node-line';
import { noteHouseNodeList } from '@/app/lib/house-without-server';

/*
 * 4017c: what each call signs, the body it sends and what the server's answer
 * means are the core's (`core/src/cards/house/node_list.rs`, card 6 6.141
 * part 10b, start module); the fetches and the signatures stay here.
 */

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export type SpaceNodeStatus = 'active' | 'revoked';

export interface SpaceNode {
  id: string;
  space_id: string;
  public_key: string;
  label: string;
  scoped_rooms: string[];
  status: SpaceNodeStatus;
  registered_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  // 1217c: vom Server angereichert (Online = aktive WS-Session des Daemons).
  is_online?: boolean;
  // 3400cx: the https address the node serves the house's page at
  // (`PUBLIC_PAGE_URL`, named at node_auth); null without one.
  page_url?: string | null;
  // 5567: the node's house line address (`HOUSE_LINE_URL`, named at
  // node_auth) with the node key's signature — unchecked; a member keeps it
  // only after `verifyNodeHouseLines` (node-olm-bundle.ts).
  house_line?: { url: string; sig: string } | null;
  // 3510aj: 'main' holds the house, 'traffic' only passes sealed traffic on
  // (video to many). Missing from an older server = 'main'.
  kind?: 'main' | 'traffic';
  // 3510am: the stamp of the house grant the server holds for it (null = none).
  grant_issued_at?: number | null;
  // 3510j: what an online node carries — only for founder/admin devices and the
  // node's setter; anyone else gets no field. `null` counts: the node has not
  // said yet (just connected, or a daemon from before 3510j).
  load?: SpaceNodeLoad | null;
  // 5528b: house monitoring — the node's own health as it last told it (also
  // while offline; absent when it told nothing since the server's start). Same
  // people as `load`.
  health?: SpaceNodeHealth | null;
  // 3510cn: the node's Olm bundle (its public 1:1 keys), as the node posted it.
  // Worth nothing before `verifyNodeOlmBundle` (node-olm-bundle.ts) checked it
  // against the house grant.
  olm_bundle?: NodeOlmBundle | null;
  // 3510eo: its founder-signed house grant as the server holds it — unchecked;
  // a joiner takes its key only after `verifyIncomingNodeGrants` (node-join.ts).
  grant?: unknown;
}

/** 3510j: a node's load, counts since its daemon started (server.js `nodeLoadOf`). */
export interface SpaceNodeLoad {
  /** The server's clock: since when this node's line is up. */
  online_since: string | null;
  started_at: string | null;
  received: number | null;
  sent: number | null;
  members: number | null;
  storage_bytes: number | null;
  reported_at: string | null;
}

/** 5528b: a node's own health (daemon/health.js, server `cleanNodeHealth`). */
export interface SpaceNodeHealth {
  /** Whether members reach its house line from outside (null: never checked). */
  reach: {
    at: string | null;
    reachable: boolean;
    tls: 'valid' | 'expired' | 'wrong_name' | 'untrusted' | 'none' | null;
    notAfter: string | null;
    reason: 'name_unknown' | 'name_elsewhere' | 'closed' | 'no_tls' | 'not_house_line' | null;
  } | null;
  /** Its house line certificate (null: no house line on this node). */
  cert: { state: 'valid' | 'renew_late' | 'expired' | 'unreadable' | 'none'; notAfter: string | null } | null;
  /** Its own line to our server: breaks in the last 24 hours. */
  line: { drops_24h: number | null };
  /**
   * 5528c: what members' apps told the node about their way to it in the last
   * 24 h — how many devices, the sum per word (`unreached`: never opened,
   * `login_failed`, `dropped`: an open line broke), the last time. Null from a
   * node before 5528c.
   */
  members_24h?: { devices: number | null; unreached: number | null; login_failed: number | null; dropped: number | null; last_at: string | null } | null;
  reported_at: string;
}

export interface ClaimSpaceNodeInput {
  token: string;
  space_id: string;
  claimed_by: string;
  signingKey: SigningKey;
  scoped_rooms?: string[];
  label?: string;
}

export type ClaimError =
  | 'token_not_found'
  | 'token_already_claimed'
  | 'token_expired'
  | 'device_id_header_required'
  | 'claimed_by_mismatch'
  | 'signature_required'
  | 'timestamp_skew'
  | 'invalid_signature'
  // 1273 Schritt R / 3510s: Der Server nimmt einen Knoten nur vom Gruender und
  // seinen Admins an (Aras 3510p). Denselben Code gibt er auch fuer ein Haus,
  // das er gar nicht kennt — ein fremdes und ein nicht existierendes Haus sehen
  // gleich aus.
  | 'not_space_admin'
  | 'invalid'
  | 'network';

/**
 * 3510al: a claim PROPOSES the house — the node exists once its owner typed
 * Code A at the node and the node confirmed (`node-pairing.ts`).
 */
export interface ClaimResult {
  ok: boolean;
  error?: ClaimError;
}

export async function claimSpaceNode(input: ClaimSpaceNodeInput): Promise<ClaimResult> {
  try {
    const timestamp = Date.now();
    const signature = await signData(
      input.signingKey,
      houseRoles<string>('nodeClaimString', { token: T(input.token), spaceId: T(input.space_id), claimedBy: T(input.claimed_by), timestamp: T(timestamp) }),
    );
    const { signingKey: _key, ...fields } = input;
    void _key;
    const res = await fetch(`${BASE}/space-node/claim`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': input.claimed_by },
      // 3510al: always a proposal — the node confirms it after Code A.
      body: houseRoles<string>('nodeClaimBody', { input: T(fields), signature: T(signature), timestamp: T(timestamp) }),
    });
    const data = await res.json().catch(() => ({}));
    return houseRoles<ClaimResult>('nodeClaimAnswer', { ok: T(res.ok), data: T(data) });
  } catch {
    return { ok: false, error: 'network' };
  }
}

export async function listSpaceNodes(
  spaceId: string,
  callerId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceNode[]> {
  return (await readSpaceNodes(spaceId, callerId, signingKey, publicKeyJwk, opts)) ?? [];
}

/**
 * 3400cx: like {@link listSpaceNodes}, but `null` when the list could not be
 * read — for a caller that must not take „no answer" for „no node" (**P16**).
 */
export async function readSpaceNodes(
  spaceId: string,
  callerId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceNode[] | null> {
  // Audit 248b: Listen-Endpoint ist signatur-gegatet (vorher anonym offen). Die
  // Signatur über `list-nodes|<space_id>|<device_id>|<timestamp>` weist den
  // Aufrufer als registrierten Nutzer aus; der Server verifiziert gegen den im
  // WS-Login bewiesenen Schlüssel (`verifyEcdsaSignature`). Skew ±60 s.
  // 5530z: a key that asks for a touch does not sign a list read — the session
  // token its proven line got says the same (`x-session-token`, 240e).
  const token = signingKey.keyType === 'webauthn' ? sessionTokenOfOwnDevice(callerId) : null;
  const timestamp = Date.now();
  const signature = token ? '' : await signData(signingKey, houseRoles<string>('nodeListString', { spaceId: T(spaceId), callerId: T(callerId), timestamp: T(timestamp) }));
  const url = new URL(`${BASE}/space-nodes`, window.location.origin);
  url.searchParams.set('space_id', spaceId);
  if (opts.includeRevoked) url.searchParams.set('include_revoked', '1');
  try {
    // 2957 B1: signature and timestamp go as headers, not in the URL (URLs end
    // up in access logs and history).
    const res = await fetch(url.toString(), {
      headers: token ? { 'x-aregoland-id': callerId, 'x-session-token': token } : {
        'x-aregoland-id': callerId,
        'x-aregoland-signature': signature,
        'x-aregoland-timestamp': String(timestamp),
        // 3510hb: a house profile is proven on the line by token, not by its
        // key — its self-certifying public key lets the server check the
        // signature (without it a profile's call came back 401: no node copy
        // of its join request, no name to the node).
        // 3886b: every caller sends it. The key proven at the WS login is gone
        // while the line reconnects; a read in that second came back 401
        // invalid_signature (#143, 4 GETs right after a wake-up).
        'x-aregoland-pubkey': JSON.stringify(publicKeyJwk),
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const nodes = houseRoles<SpaceNode[] | null>('nodeListAnswer', { data: T(data) });
    noteHouseNodeList(spaceId, nodes); // 5530dz: a house without a main node is closed
    return nodes;
  } catch {
    return null;
  }
}

/**
 * 2702x — a node's name (Aras 2702ap). The setter or the founder of the house;
 * signed like the removal (`relabel|<node_id>|<label>|<device_id>|<ts>`).
 * The server trims and caps the name (120), so it is signed as it will stand.
 */
export type RelabelResult = { ok: true; label: string } | { ok: false; error: 'not_space_admin' | 'invalid' | 'network' };

export async function relabelSpaceNode(
  nodeId: string,
  label: string,
  renamedBy: string,
  signingKey: SigningKey,
): Promise<RelabelResult> {
  const clean = houseRoles<string>('nodeLabelClean', { label: T(label) });
  if (!clean) return { ok: false, error: 'invalid' };
  try {
    const timestamp = Date.now();
    const signature = await signData(signingKey, houseRoles<string>('nodeRelabelString', { nodeId: T(nodeId), label: T(clean), renamedBy: T(renamedBy), timestamp: T(timestamp) }));
    const res = await fetch(`${BASE}/space-node-label`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': renamedBy },
      body: houseRoles<string>('nodeRelabelBody', { nodeId: T(nodeId), label: T(clean), renamedBy: T(renamedBy), signature: T(signature), timestamp: T(timestamp) }),
    });
    const data = await res.json().catch(() => ({}));
    return houseRoles<RelabelResult>('nodeRelabelAnswer', { ok: T(res.ok), data: T(data) });
  } catch {
    return { ok: false, error: 'network' };
  }
}

/**
 * 2702x — hand a SEALED packet to one node of the house (`POST /space-node-send`).
 * The caller seals (`space-wishes-node.ts`); this only carries it, under the
 * proven session. Same `ok` whether the node is online or not.
 */
export async function postSealedToNode(spaceId: string, nodeId: string, enc: string, sessionToken: string, kind: 'wishes' | 'site' = 'wishes'): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/space-node-send`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-session-token': sessionToken },
      // 3400: `kind: 'site'` — the house's public page (space-site-node.ts);
      // the server stamps it `node_site` and takes it only from the founder.
      body: houseRoles<string>('nodeSealedBody', { spaceId: T(spaceId), nodeId: T(nodeId), enc: T(enc), kind: T(kind) }),
    });
    // 5645a: the same packet over the house line to that node (house-node-line.ts),
    // unless the server refused it — its gates hold for both ways while it stands.
    const copied = res.status < 400 && copyPacketToHouseLine(spaceId, nodeId, enc, kind);
    return res.ok || copied;
  } catch {
    // Our server out of reach: the house line alone carries it.
    return copyPacketToHouseLine(spaceId, nodeId, enc, kind);
  }
}

export async function revokeSpaceNode(
  nodeId: string,
  revokedBy: string,
  signingKey: SigningKey,
): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const signature = await signData(
      signingKey,
      houseRoles<string>('nodeRevokeString', { nodeId: T(nodeId), revokedBy: T(revokedBy), timestamp: T(timestamp) }),
    );
    const res = await fetch(`${BASE}/space-node/${encodeURIComponent(nodeId)}`, {
      method: 'DELETE',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': revokedBy },
      body: houseRoles<string>('nodeRevokeBody', { revokedBy: T(revokedBy), signature: T(signature), timestamp: T(timestamp) }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 3510am: posts the founder's house grant for a node (or its withdrawal) to the
 * server, which then counts the node as the founder on that house's routes
 * (see `node-grant.ts`). Signed by a device of the founder's account. `true`
 * also for `stale_grant` — the server already holds this or a newer one.
 */
export async function postNodeGrant(
  grant: { space_id: string; node_id: string; issued_at: number; active: boolean },
  grantedBy: string,
  signingKey: SigningKey,
): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const signature = await signData(
      signingKey,
      houseRoles<string>('nodeGrantPostString', { grant: T(grant), grantedBy: T(grantedBy), timestamp: T(timestamp) }),
    );
    const res = await fetch(`${BASE}/space-node/grant`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': grantedBy },
      body: houseRoles<string>('nodeGrantPostBody', { grant: T(grant), grantedBy: T(grantedBy), signature: T(signature), timestamp: T(timestamp) }),
    });
    if (res.ok) return true;
    const data = await res.json().catch(() => ({}));
    return houseRoles<boolean>('nodeGrantPostAnswer', { ok: T(false), data: T(data) });
  } catch {
    return false;
  }
}

/**
 * Online-Indikator. Primärquelle ist `is_online` aus dem Server-Response
 * (basiert auf aktiven WS-Sessions des Daemons). Fallback ist `status` ==
 * 'active' — wenn der Server-Endpoint das Feld nicht liefert, gilt jeder
 * aktive Knoten als verfügbar.
 */
/** 5528d: a finding of house monitoring — `key` names what is wrong with its likely cause. */
export type NodeFindingLevel = 'ok' | 'warn' | 'bad';
export interface NodeFinding {
  key: string;
  level: NodeFindingLevel;
  /** What the text names: ISO times (`since`, `notAfter`, `checkedAt`, `lastAt`) and counts. */
  values: Record<string, string | number>;
}

/**
 * 5528d: what the founder is told about one node (card 6.73 „House
 * monitoring"): the worst level and the findings, worst first; a node with
 * nothing wrong has the one finding `ok`. Decided in the core
 * (`core/src/cards/house/node_health.rs`) at this moment.
 */
export function nodeFindings(node: SpaceNode): { level: NodeFindingLevel; findings: NodeFinding[] } {
  return houseRoles<{ level: NodeFindingLevel; findings: NodeFinding[] }>('nodeFindings', { node: T(node) });
}

export function isNodeOnline(node: SpaceNode): boolean {
  return houseRoles<boolean>('isNodeOnline', { node: T(node) });
}
