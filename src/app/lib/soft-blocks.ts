/**
 * Aregoland — Soft-Block-Helper (Aufgabe 1176, „Niu Niu Niu")
 *
 * Soft-Blocks sind die Eskalations-Stufe VOR dem permanenten EUDI-Hash-Bann:
 * eine spezifische Aktion (z.B. „Posten in diesem Raum") wird für N Tage
 * gesperrt; die App selbst bleibt nutzbar. Setzer ist ein Gründer/Admin, der
 * Trigger ist eine Meldung im Meldungen-Tab (siehe 1171b). Die 3-Stufen-
 * Eskalation (1–2d → 7d → 30d) lebt server-seitig via `suggestion`.
 */
const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export type SoftBlockScope = 'space-post' | 'space-call' | 'world-post' | 'message-send';

export interface SoftBlock {
  id: string;
  aregoland_id: string;
  scope: SoftBlockScope;
  scope_target: string;
  reason: string;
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
  aregoland_id: string;
  scope: SoftBlockScope;
  scope_target: string;
  reason?: string;
  duration_days: number;
  set_by: string;
}

/** Setzt einen neuen Soft-Block. Liefert den Eintrag zurück. */
export async function setSoftBlock(input: SetSoftBlockInput): Promise<SoftBlock | null> {
  try {
    const res = await fetch(`${BASE}/soft-block`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.block ?? null;
  } catch {
    return null;
  }
}

/**
 * Listet Blocks für eine Aregoland-ID. Liefert auch eine Stufe-Empfehlung für
 * den nächsten Block (basierend auf 30d/90d-Counter).
 */
export async function listSoftBlocks(
  aregolandId: string,
  opts: { includeInactive?: boolean } = {},
): Promise<{ blocks: SoftBlock[]; suggestion: SoftBlockSuggestion }> {
  const url = new URL(`${BASE}/soft-blocks`, window.location.origin);
  url.searchParams.set('aregoland_id', aregolandId);
  if (opts.includeInactive) url.searchParams.set('include_inactive', '1');
  try {
    const res = await fetch(url.toString());
    if (!res.ok) return { blocks: [], suggestion: { stage: 1, days: 1, count30: 0, count90: 0 } };
    return await res.json();
  } catch {
    return { blocks: [], suggestion: { stage: 1, days: 1, count30: 0, count90: 0 } };
  }
}

/** Widerruft einen Block. Wird vom Setzer (Admin) aufgerufen. */
export async function revokeSoftBlock(id: string, revokedBy: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/soft-block/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ revoked_by: revokedBy }),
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
