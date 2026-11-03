/**
 * Aregoland — Soft-Block-Helper (Aufgabe 1176, „Niu Niu Niu")
 *
 * Soft-Blocks sind die Eskalations-Stufe VOR dem permanenten EUDI-Hash-Bann:
 * eine spezifische Aktion (z.B. „Posten in diesem Raum") wird für N Tage
 * gesperrt; die App selbst bleibt nutzbar. Setzer ist ein Gründer/Admin, der
 * Trigger ist eine Meldung im Meldungen-Tab (siehe 1171b). Die 3-Stufen-
 * Eskalation (1–2d → 7d → 30d) lebt server-seitig via `suggestion`.
 */
import { proofHeaders } from '@/app/lib/proof-headers';
import { signData, type SigningKey } from '@/app/auth/crypto';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { encryptStringForRecipient, decryptStringFromSender, isEncryptedRecipientName } from '@/app/lib/cross-owner-crypto';
import { getLearnedIdentityKey } from '@/app/lib/learned-identity-keys';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { loadIdentity, type UserIdentity } from '@/app/auth/identity';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/**
 * Eigentümer-Nachweis für die Soft-Block-Schreib-/Lese-Endpoints (Aufgabe 240b,
 * Audit 6.65 B1/B2). Der Setzer/Widerrufer/Leser weist sich mit seinem privaten
 * Identitäts-Schlüssel aus; der Server prüft die Signatur via
 * verifyIdentityOwnership. Verhindert, dass Fremde anonym sperren/freigeben oder
 * die Sperr-Liste samt Begründung abgreifen.
 */
export interface SoftBlockAuth {
  callerId: string;
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}

// Aufgabe 240b (Audit 6.65 B3): Nur die zwei tatsächlich durchgesetzten Scopes.
// 'world-post'/'message-send' wurden nirgends geprüft und lehnt der Server jetzt ab.
export type SoftBlockScope = 'space-post' | 'space-call';

export interface SoftBlock {
  id: string;
  device_id: string;
  scope: SoftBlockScope;
  scope_target: string;
  /** Readable reason — on this device only: the setter's own copy, or the
   *  blocked person's after opening `reason_sealed`. The server sends ''. */
  reason: string;
  /** 3398c: the reason sealed for the blocked person (`enc:pw1:`). */
  reason_sealed?: string | null;
  set_by: string;
  set_at: string;
  expires_at: string;
  status: 'active' | 'expired' | 'revoked';
  revoked_at?: string | null;
  revoked_by?: string | null;
}

export interface SoftBlockSuggestion {
  stage: 1 | 2 | 3;
  days: number;
  count30: number;
  count90: number;
}

export interface SetSoftBlockInput {
  device_id: string;
  scope: SoftBlockScope;
  scope_target: string;
  reason?: string;
  duration_days: number;
  set_by: string;
}

/**
 * 3398c: the reason sealed for the blocked person, with the key learned from
 * meeting them (the same source as the cross-owner copy, 374-A). '' when there
 * is no reason or no learned key — then the block goes without one, and only
 * the setter's own copy keeps it.
 */
async function sealReasonFor(deviceId: string, reason: string): Promise<string> {
  if (!reason) return '';
  const jwk = getLearnedIdentityKey(deviceId);
  if (!jwk) return '';
  try { return await encryptStringForRecipient(deviceId, jwk, reason); } catch { return ''; }
}

/**
 * Setzt einen neuen Soft-Block. Liefert den Eintrag zurück. `auth.callerId` muss
 * gleich `input.set_by` sein — der Server prüft die Signatur (240b/B1).
 *
 * 3398c: the reason never goes to the server readable — only sealed for the
 * blocked person, and that sealed form is under the signature (v3).
 */
export async function setSoftBlock(input: SetSoftBlockInput, auth: SoftBlockAuth): Promise<SoftBlock | null> {
  // 4012x: nobody blocks himself (the server refuses it too, `target_is_self`).
  if (isSelfBlockTarget(input.device_id, input.set_by, auth.callerId)) return null;
  try {
    const timestamp = Date.now();
    const reason = String(input.reason ?? '').trim();
    const reasonSealed = await sealReasonFor(input.device_id, reason);
    const canonical = `soft-block-set:v3|${auth.callerId}|${input.device_id}|${input.scope}|${input.scope_target}|${input.duration_days}|${reasonSealed}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const { reason: _readable, ...rest } = input;
    void _readable;
    const res = await fetch(`${BASE}/soft-block`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ ...rest, reason_sealed: reasonSealed, signature, timestamp, set_by_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const block = (data.block ?? null) as SoftBlock | null;
    // The setter's own copy keeps what they typed.
    return block ? { ...block, reason } : null;
  } catch {
    return null;
  }
}

/**
 * 3398c: open the sealed reasons of MY blocks (the blocked person is the recipient).
 * 4007v: with the key of the identity that asked — in a house joined under a
 * house profile (3301, the default) that is the profile, not the page's main
 * identity; asking only the main one left every such reason blank.
 */
async function openReasons(blocks: SoftBlock[], myDeviceId: string, opener?: Pick<UserIdentity, 'deviceId' | 'privateKeyJwk'> | null): Promise<SoftBlock[]> {
  const identity = opener?.deviceId === myDeviceId ? opener : loadIdentity();
  const openingKey = identity && identity.deviceId === myDeviceId ? getOpeningKey(identity) : null;
  return Promise.all(blocks.map(async (b) => {
    const sealed = b.reason_sealed;
    if (!openingKey || typeof sealed !== 'string' || !isEncryptedRecipientName(sealed)) return { ...b, reason: '' };
    try {
      return { ...b, reason: await decryptStringFromSender(openingKey, myDeviceId, sealed) };
    } catch {
      return { ...b, reason: '' };
    }
  }));
}

/**
 * Listet Blocks für eine Aregoland-ID. Liefert auch eine Stufe-Empfehlung für
 * den nächsten Block (basierend auf 30d/90d-Counter).
 */
export async function listSoftBlocks(
  deviceId: string,
  auth: SoftBlockAuth,
  opts: { includeInactive?: boolean; spaceId?: string; opener?: Pick<UserIdentity, 'deviceId' | 'privateKeyJwk'> | null } = {},
): Promise<{ blocks: SoftBlock[]; suggestion: SoftBlockSuggestion; failed?: true }> {
  // `failed` tells "could not ask" apart from "no blocks": a caller that shows
  // the user's own block keeps what it has instead of clearing it.
  const empty = { blocks: [], suggestion: { stage: 1 as const, days: 1, count30: 0, count90: 0 }, failed: true as const };
  const url = new URL(`${BASE}/soft-blocks`, window.location.origin);
  url.searchParams.set('device_id', deviceId);
  if (opts.includeInactive) url.searchParams.set('include_inactive', '1');
  // 3408: the stage suggestion counts the blocks of this one house and comes
  // only to who may moderate it; without `spaceId` it stays the first stage.
  if (opts.spaceId) url.searchParams.set('space_id', opts.spaceId);
  try {
    // Auth (240b/B2): Aufrufer signiert die Abfrage; volle Datensätze (inkl.
    // reason) bekommt nur der Betroffene selbst zurück, sonst nur `suggestion`.
    const timestamp = Date.now();
    const canonical = `soft-blocks-list|${auth.callerId}|${deviceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(url.toString(), {
      headers: { 'x-aregoland-id': auth.callerId, ...proofHeaders({ signature, timestamp, publicKeyJwk: auth.publicKeyJwk }) },
    });
    if (!res.ok) return empty;
    const data = await res.json() as { blocks?: SoftBlock[]; suggestion: SoftBlockSuggestion };
    const blocks = Array.isArray(data.blocks) && deviceId === auth.callerId
      ? await openReasons(data.blocks, deviceId, opts.opener)
      : (data.blocks ?? []);
    return { ...data, blocks };
  } catch {
    return empty;
  }
}

/**
 * 3301 (U1b): a member's ACTIVE blocks in one house, as its founder or a holder
 * of the moderation right sees them (the server answers only those). `null`:
 * could not ask — the caller must not read that as „no block".
 */
export async function listSpaceSoftBlocks(
  deviceId: string,
  spaceId: string,
  auth: SoftBlockAuth,
): Promise<SoftBlock[] | null> {
  const url = new URL(`${BASE}/soft-blocks`, window.location.origin);
  url.searchParams.set('device_id', deviceId);
  url.searchParams.set('space_id', spaceId);
  try {
    const timestamp = Date.now();
    const canonical = `soft-blocks-list|${auth.callerId}|${deviceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(url.toString(), {
      headers: { 'x-aregoland-id': auth.callerId, ...proofHeaders({ signature, timestamp, publicKeyJwk: auth.publicKeyJwk }) },
    });
    if (!res.ok) return null;
    const data = await res.json() as { blocks?: unknown };
    return Array.isArray(data?.blocks) ? data.blocks as SoftBlock[] : null;
  } catch {
    return null;
  }
}

/**
 * Widerruft einen Block. Wird vom Setzer (Admin) aufgerufen. `auth.callerId`
 * muss gleich `revokedBy` sein — der Server prüft die Signatur (240b/B1).
 */
export async function revokeSoftBlock(id: string, revokedBy: string, auth: SoftBlockAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `soft-block-revoke|${auth.callerId}|${id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/soft-block/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ revoked_by: revokedBy, signature, timestamp, revoked_by_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Liefert den nächsten aktiven Block für eine ID + Scope-Tupel (null = frei). */
export function findActiveBlock(
  blocks: SoftBlock[],
  scope: SoftBlockScope,
  scopeTarget: string,
  now: number = Date.now(),
): SoftBlock | null {
  for (const b of blocks) {
    if (b.scope !== scope || b.scope_target !== scopeTarget) continue;
    if (b.status !== 'active') continue;
    if (new Date(b.expires_at).getTime() <= now) continue;
    return b;
  }
  return null;
}

/** Formatiert ein ISO-Datum als deutsches Datum + Uhrzeit. */
export function formatBlockExpiry(iso: string): string {
  const d = new Date(iso);
  const dd = d.getDate().toString().padStart(2, '0');
  const mm = (d.getMonth() + 1).toString().padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = d.getHours().toString().padStart(2, '0');
  const mi = d.getMinutes().toString().padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${mi}`;
}

/**
 * 2957de: The blocks THIS device set from a report, by report id. The server
 * hands full block records (with the id a revoke needs) only to the blocked
 * person (240b/B2) — so a moderator's report row lost its „Soft-Block widerrufen“
 * at the next reload and offered „Soft-Block setzen“ again while the block was
 * still in force. Only active, unexpired blocks are kept.
 */
const SET_BLOCKS_KEY = localKey("aregoland_soft_blocks_set_from_reports", {
  stays: "device",
  why: "Welche Sperre dieses Gerät aus einer Meldung gesetzt hat — fremde Sperren gibt der Server nur dem Betroffenen heraus.",
});

/** 4012x: is the block's target the one who sets it? Such a block is no block. */
export function isSelfBlockTarget(target: string | undefined, setBy: string | undefined, callerId?: string): boolean {
  if (!target) return false;
  return target === setBy || (!!callerId && target === callerId);
}

function liveBlocks(map: unknown, nowMs: number): Record<string, SoftBlock> {
  const out: Record<string, SoftBlock> = {};
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  for (const [reportId, b] of Object.entries(map as Record<string, unknown>)) {
    const block = b as Partial<SoftBlock> | null;
    if (!block || typeof block.id !== 'string' || block.status !== 'active') continue;
    // 4012x: a block set on oneself (possible before 4012x) is dropped — the
    // server dropped it as well; it only held a moderator out of his house.
    if (isSelfBlockTarget(block.device_id, block.set_by)) continue;
    const until = typeof block.expires_at === 'string' ? Date.parse(block.expires_at) : NaN;
    if (!Number.isFinite(until) || until <= nowMs) continue;
    out[reportId] = block as SoftBlock;
  }
  return out;
}

/** The blocks this device set from reports that are still in force. */
export function loadBlocksSetFromReports(nowMs: number = Date.now()): Record<string, SoftBlock> {
  try { return liveBlocks(JSON.parse(readLocal(SET_BLOCKS_KEY) ?? '{}'), nowMs); } catch { return {}; }
}

/** Store the map (expired and revoked ones fall out). */
export function saveBlocksSetFromReports(map: Record<string, SoftBlock>, nowMs: number = Date.now()): void {
  writeLocal(SET_BLOCKS_KEY, JSON.stringify(liveBlocks(map, nowMs)));
}
