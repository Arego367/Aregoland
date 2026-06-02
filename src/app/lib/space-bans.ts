/**
 * Aregoland — Permanent-Bann-Helper (Aufgabe 1208, Haus-Hausrecht auf EUDI-Ebene)
 *
 * Permanente Aussperrung einer Aregoland-ID aus einem konkreten Space.
 * Setzer ist ein Gründer/Admin, Trigger ist eine Meldung im Meldungen-Tab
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
 * freigeben oder die Bann-Liste samt Begründung abgreifen. Die Founder/Admin-
 * Rolle selbst gated der Client (Server führt kein Mitglieder-Roster).
 */
export interface SpaceBanAuth {
  callerId: string;
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}

export interface SpaceBan {
  id: string;
  space_id: string;
  aregoland_id: string;
  reason: string;
  set_by: string;
  set_at: string;
  status: 'active' | 'revoked';
  revoked_at?: string | null;
  revoked_by?: string | null;
}

export interface SetSpaceBanInput {
  space_id: string;
  aregoland_id: string;
  reason?: string;
  set_by: string;
}

/**
 * Setzt einen neuen Permanent-Bann. Liefert den Eintrag zurück. `auth.callerId`
 * muss gleich `input.set_by` sein — der Server prüft die Signatur (246b).
 */
export async function setSpaceBan(input: SetSpaceBanInput, auth: SpaceBanAuth): Promise<SpaceBan | null> {
  try {
    const timestamp = Date.now();
    const canonical = `space-ban-set|${auth.callerId}|${input.space_id}|${input.aregoland_id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ ...input, signature, timestamp, set_by_public_key_jwk: auth.publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.ban ?? null;
  } catch {
    return null;
  }
}

/**
 * Aktive Banns für ein Space (Founder/Admin-Sicht im Meldungen-Tab). Signierte
 * Abfrage (246b): der Server gibt die Liste nur an ausgewiesene Aufrufer heraus
 * — die Founder/Admin-Rolle selbst gated der Client.
 */
export async function listSpaceBansForSpace(
  spaceId: string,
  auth: SpaceBanAuth,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceBan[]> {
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
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.bans) ? data.bans : [];
  } catch {
    return [];
  }
}

/**
 * Aktive Banns für die eigene Aregoland-ID — sowohl direkt verknüpft als auch
 * über den EUDI-Hash gespiegelt. Wird in der „Aktive Sperren"-Sektion in den
 * Einstellungen gerendert (Card 2.4.32). Signierte Abfrage (246b): die vollen
 * Datensätze bekommt nur der Betroffene selbst (callerId == aregolandId).
 */
export async function listSpaceBansForUser(aregolandId: string, auth: SpaceBanAuth): Promise<SpaceBan[]> {
  const url = new URL(`${BASE}/space-bans-for-user`, window.location.origin);
  url.searchParams.set('aregoland_id', aregolandId);
  try {
    const timestamp = Date.now();
    const canonical = `space-bans-for-user|${auth.callerId}|${aregolandId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    url.searchParams.set('ts', String(timestamp));
    url.searchParams.set('sig', signature);
    url.searchParams.set('caller_pubkey', JSON.stringify(auth.publicKeyJwk));
    const res = await fetch(url.toString(), { headers: { 'x-aregoland-id': auth.callerId } });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.bans) ? data.bans : [];
  } catch {
    return [];
  }
}

/**
 * Widerruft einen Bann (Admin-Aktion). `auth.callerId` muss gleich `revokedBy`
 * sein — der Server prüft die Signatur (246b).
 */
export async function revokeSpaceBan(id: string, revokedBy: string, auth: SpaceBanAuth): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const canonical = `space-ban-revoke|${auth.callerId}|${id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-ban/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ revoked_by: revokedBy, signature, timestamp, revoked_by_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Liefert den aktiven Bann für einen User in einem Space (oder null). */
export function findActiveSpaceBan(
  bans: SpaceBan[],
  spaceId: string,
  aregolandId: string,
): SpaceBan | null {
  for (const b of bans) {
    if (b.status !== 'active') continue;
    if (b.space_id !== spaceId) continue;
    if (b.aregoland_id !== aregolandId) continue;
    return b;
  }
  return null;
}
