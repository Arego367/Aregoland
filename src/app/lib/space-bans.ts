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
const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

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

/** Setzt einen neuen Permanent-Bann. Liefert den Eintrag zurück. */
export async function setSpaceBan(input: SetSpaceBanInput): Promise<SpaceBan | null> {
  try {
    const res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.ban ?? null;
  } catch {
    return null;
  }
}

/** Aktive Banns für ein Space (Founder/Admin-Sicht im Meldungen-Tab). */
export async function listSpaceBansForSpace(
  spaceId: string,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceBan[]> {
  const url = new URL(`${BASE}/space-bans`, window.location.origin);
  url.searchParams.set('space_id', spaceId);
  if (opts.includeRevoked) url.searchParams.set('include_revoked', '1');
  try {
    const res = await fetch(url.toString());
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
 * Einstellungen gerendert (Card 2.4.32).
 */
export async function listSpaceBansForUser(aregolandId: string): Promise<SpaceBan[]> {
  const url = new URL(`${BASE}/space-bans-for-user`, window.location.origin);
  url.searchParams.set('aregoland_id', aregolandId);
  try {
    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.bans) ? data.bans : [];
  } catch {
    return [];
  }
}

/** Widerruft einen Bann (Admin-Aktion). */
export async function revokeSpaceBan(id: string, revokedBy: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/space-ban/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ revoked_by: revokedBy }),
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
