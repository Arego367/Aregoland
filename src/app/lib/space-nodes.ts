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
 * `x-aregoland-id`-Header + ECDSA-Signatur des Setzers, damit niemand mit
 * Sicht auf den Pairing-Token den Daemon an einen fremden Space binden kann.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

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
  | 'aregoland_id_header_required'
  | 'claimed_by_mismatch'
  | 'signature_required'
  | 'timestamp_skew'
  | 'invalid_signature'
  | 'invalid'
  | 'network';

export interface ClaimResult {
  ok: boolean;
  node?: SpaceNode;
  error?: ClaimError;
}

export async function claimSpaceNode(input: ClaimSpaceNodeInput): Promise<ClaimResult> {
  try {
    const timestamp = Date.now();
    const signature = await signData(
      input.signingKey,
      `claim|${input.token}|${input.space_id}|${input.claimed_by}|${timestamp}`,
    );
    const res = await fetch(`${BASE}/space-node/claim`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': input.claimed_by },
      body: JSON.stringify({
        token: input.token,
        space_id: input.space_id,
        claimed_by: input.claimed_by,
        scoped_rooms: input.scoped_rooms,
        label: input.label,
        signature,
        timestamp,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data.node) {
      return { ok: true, node: data.node as SpaceNode };
    }
    const errCode = typeof data?.error === 'string' ? data.error : 'invalid';
    return { ok: false, error: errCode as ClaimError };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export async function listSpaceNodes(
  spaceId: string,
  callerId: string,
  signingKey: SigningKey,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceNode[]> {
  // Audit 248b: Listen-Endpoint ist signatur-gegatet (vorher anonym offen). Die
  // Signatur über `list-nodes|<space_id>|<aregoland_id>|<timestamp>` weist den
  // Aufrufer als registrierten Nutzer aus; der Server verifiziert gegen das
  // user_directory. Skew ±60 s.
  const timestamp = Date.now();
  const signature = await signData(signingKey, `list-nodes|${spaceId}|${callerId}|${timestamp}`);
  const url = new URL(`${BASE}/space-nodes`, window.location.origin);
  url.searchParams.set('space_id', spaceId);
  url.searchParams.set('signature', signature);
  url.searchParams.set('timestamp', String(timestamp));
  if (opts.includeRevoked) url.searchParams.set('include_revoked', '1');
  try {
    const res = await fetch(url.toString(), { headers: { 'x-aregoland-id': callerId } });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.nodes) ? (data.nodes as SpaceNode[]) : [];
  } catch {
    return [];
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
      `revoke|${nodeId}|${revokedBy}|${timestamp}`,
    );
    const res = await fetch(`${BASE}/space-node/${encodeURIComponent(nodeId)}`, {
      method: 'DELETE',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': revokedBy },
      body: JSON.stringify({ revoked_by: revokedBy, signature, timestamp }),
    });
    return res.ok;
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
export function isNodeOnline(node: SpaceNode): boolean {
  if (node.status !== 'active') return false;
  return node.is_online ?? false;
}
