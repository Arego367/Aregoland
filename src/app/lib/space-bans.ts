/**
 * Aregoland — Permanent-Bann-Helper (Aufgabe 1208, Haus-Hausrecht auf EUDI-Ebene)
 *
 * Permanente Aussperrung einer Aregoland-ID aus einem konkreten Space.
 * Setzer ist der Gründer des Hauses (1286: der Server prüft das gegen den
 * Gründer, den er festhält), Trigger ist eine Meldung im Meldungen-Tab
 * (siehe Card 6.63 + 6.65). Der Server löst beim Setzen den EUDI-Hash auf
 * und persistiert ihn parallel — damit ein abgespaltenes Zweit-Profil der
 * gleichen Person den Bann ebenfalls trifft. Das Haus/UI sieht den eudi_hash
 * niemals: Server-Responses filtern das Feld heraus.
 *
 * Wirkt nur in dem einen Space — plattformweit ist die Person weiter normal
 * nutzbar. Ein App-weiter EUDI-Bann gibt es nur auf Gerichtsbeschluss und
 * läuft NICHT über diesen Pfad.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/**
 * Eigentümer-Nachweis für die Permanent-Bann-Endpoints (Aufgabe 246b, Audit
 * 6.71). Analog zum Soft-Block-Pfad (240b/B1): Setzer/Widerrufer/Leser weist
 * sich mit seinem privaten Identitäts-Schlüssel aus; der Server prüft die
 * Signatur via verifyIdentityOwnership. Verhindert, dass Fremde anonym bannen/
 * freigeben oder die Bann-Liste samt Begründung abgreifen. Setzen, Aufheben und
 * die Haus-Liste erlaubt der Server nur dem Gründer (1286) — sonst 403
 * `not_space_founder`.
 */
export interface SpaceBanAuth {
  callerId: string;
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}

export interface SpaceBan {
  id: string;
  space_id: string;
  device_id: string;
  reason: string;
  set_by: string;
  set_at: string;
  status: 'active' | 'revoked';
  revoked_at?: string | null;
  revoked_by?: string | null;
}

/**
 * Was der Betroffene über seinen eigenen Bann erfährt (1286): dass und wo er
 * gilt — ohne `id` und ohne `set_by`.
 */
export interface SpaceBanForAffected {
  space_id: string;
  reason: string;
  set_at: string;
  status: 'active';
}

/** Warum eine Bann-Aktion nicht ging: nicht der Gründer, oder sonst etwas. */
export type SpaceBanFailure = 'not_space_founder' | 'failed';

async function failureOf(res: Response): Promise<SpaceBanFailure> {
  if (res.status !== 403) return 'failed';
  const data = await res.json().catch(() => null) as { error?: string } | null;
  return data?.error === 'not_space_founder' ? 'not_space_founder' : 'failed';
}

export interface SetSpaceBanInput {
  space_id: string;
  device_id: string;
  reason?: string;
  set_by: string;
}

/**
 * Setzt einen neuen Permanent-Bann. Liefert den Eintrag zurück. `auth.callerId`
 * muss gleich `input.set_by` sein — der Server prüft die Signatur (246b) und
 * dass der Anrufer der Gründer ist (1286).
 */
export async function setSpaceBan(
  input: SetSpaceBanInput,
  auth: SpaceBanAuth,
): Promise<{ ban: SpaceBan } | { error: SpaceBanFailure }> {
  try {
    const timestamp = Date.now();
    // 2945: reason is under the signature (v2, URI-encoded).
    const canonical = `space-ban-set:v2|${auth.callerId}|${input.space_id}|${input.device_id}|${encodeURIComponent(String(input.reason ?? ''))}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ ...input, signature, timestamp, set_by_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return { error: await failureOf(res) };
    const data = await res.json();
    return data.ban ? { ban: data.ban } : { error: 'failed' };
  } catch {
    return { error: 'failed' };
  }
}

/**
 * Aktive Banns für ein Space (Gründer-Sicht). Signierte Abfrage (246b); der
 * Server gibt die Liste nur dem Gründer heraus (1286).
 *
 * 2945: `null` heißt „nicht abrufbar" (Netz, Signatur, Server-Absage, kaputte
 * Antwort) — und ist damit etwas anderes als `[]` „es gibt keine". Vorher kam
 * bei jedem Fehler `[]` zurück, und eine Liste wäre als „keine Sperren"
 * erschienen, obwohl sie nur nicht geladen werden konnte.
 */
export async function listSpaceBansForSpace(
  spaceId: string,
  auth: SpaceBanAuth,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceBan[] | null> {
  const url = new URL(`${BASE}/space-bans`, window.location.origin);
  url.searchParams.set('space_id', spaceId);
  if (opts.includeRevoked) url.searchParams.set('include_revoked', '1');
  try {
    const timestamp = Date.now();
    const canonical = `space-bans-list|${auth.callerId}|${spaceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    url.searchParams.set('ts', String(timestamp));
    url.searchParams.set('sig', signature);
    url.searchParams.set('caller_pubkey', JSON.stringify(auth.publicKeyJwk));
    const res = await fetch(url.toString(), { headers: { 'x-aregoland-id': auth.callerId } });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.bans) ? data.bans : null;
  } catch {
    return null;
  }
}

/**
 * Aktive Banns für die eigene Aregoland-ID — sowohl direkt verknüpft als auch
 * über den EUDI-Hash gespiegelt. Wird in der „Aktive Sperren"-Sektion in den
 * Einstellungen gerendert (Card 2.4.32). Signierte Abfrage (246b): die
 * Einträge bekommt nur der Betroffene selbst (callerId == deviceId), ohne
 * `id` und `set_by` (1286). `null` = nicht abrufbar, nicht „keine" (2945).
 */
export async function listSpaceBansForUser(deviceId: string, auth: SpaceBanAuth): Promise<SpaceBanForAffected[] | null> {
  const url = new URL(`${BASE}/space-bans-for-user`, window.location.origin);
  url.searchParams.set('device_id', deviceId);
  try {
    const timestamp = Date.now();
    const canonical = `space-bans-for-user|${auth.callerId}|${deviceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    url.searchParams.set('ts', String(timestamp));
    url.searchParams.set('sig', signature);
    url.searchParams.set('caller_pubkey', JSON.stringify(auth.publicKeyJwk));
    const res = await fetch(url.toString(), { headers: { 'x-aregoland-id': auth.callerId } });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.bans) ? data.bans : null;
  } catch {
    return null;
  }
}

/**
 * Widerruft einen Bann. `auth.callerId` muss gleich `revokedBy` sein — der
 * Server prüft die Signatur (246b) und dass der Anrufer der Gründer des Hauses
 * ist, dem der Bann gehört (1286).
 */
export async function revokeSpaceBan(
  id: string,
  revokedBy: string,
  auth: SpaceBanAuth,
): Promise<{ ok: true } | { ok: false; error: SpaceBanFailure }> {
  try {
    const timestamp = Date.now();
    const canonical = `space-ban-revoke|${auth.callerId}|${id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-ban/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ revoked_by: revokedBy, signature, timestamp, revoked_by_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok ? { ok: true } : { ok: false, error: await failureOf(res) };
  } catch {
    return { ok: false, error: 'failed' };
  }
}

/** Liefert den aktiven Bann für einen User in einem Space (oder null). */
export function findActiveSpaceBan(
  bans: SpaceBan[],
  spaceId: string,
  deviceId: string,
): SpaceBan | null {
  for (const b of bans) {
    if (b.status !== 'active') continue;
    if (b.space_id !== spaceId) continue;
    if (b.device_id !== deviceId) continue;
    return b;
  }
  return null;
}
