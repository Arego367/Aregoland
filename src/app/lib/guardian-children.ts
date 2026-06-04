/**
 * Guardian-Children-Helper (1158f).
 *
 * Lokaler Cache der vom Server beim `auth_ok` mitgelieferten
 * `linked_children`-Liste. Quelle der Wahrheit bleibt der Server
 * (`/whoami`, `auth_ok`); dieser Cache erlaubt offline-Lookup für die
 * Eltern-Sicht über Kind-RoomTasks (DayView-Sub-Sektion, Räume-Tab,
 * Kalender-Bridge).
 *
 * Storage: `aregoland_linked_children` → {@link CachedLinkedChild}[]
 *
 * Schreibpfad: App.tsx beim `auth_ok` (mit `msg.linked_children`).
 * Lesepfad: read-only Helfer in Aggregator + UI-Komponenten.
 */

const STORAGE_KEY = 'aregoland_linked_children';

/** Im Cache abgelegtes Subset des Server-`linked_children`-Eintrags. */
export interface CachedLinkedChild {
  childId: string;
  /** Anzeige-Name; fällt auf nickname/firstName/lastName/childId zurück. */
  displayName: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  /**
   * 368c: Verankerter P-256-Identitäts-Public-Key des Kindes (Anker 283). Quelle
   * für die Ende-zu-Ende-Verschlüsselung von Verwalter-Freigaben (Kontakt-/Raum-
   * Name) auch offline, ohne separaten /whoami-Aufruf.
   */
  publicKeyJwk?: JsonWebKey | null;
}

interface RawLinkedChild {
  child_id?: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  displayName?: string;
  public_key_jwk?: JsonWebKey | null;
}

function resolveDisplayName(c: RawLinkedChild): string {
  const full = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
  return c.nickname?.trim() || full || c.displayName?.trim() || c.child_id || '';
}

/**
 * Persistiert die `linked_children`-Liste aus dem `auth_ok`-Paket. Wird mit
 * leerem Array aufgerufen, wenn der Server keine Kinder mehr meldet (z.B.
 * nach FSK-18-Loslösung).
 */
export function saveLinkedChildrenFromServer(rawList: unknown): void {
  if (!Array.isArray(rawList)) {
    localStorage.setItem(STORAGE_KEY, '[]');
    return;
  }
  const cleaned: CachedLinkedChild[] = [];
  for (const raw of rawList as RawLinkedChild[]) {
    if (!raw || typeof raw.child_id !== 'string' || !raw.child_id) continue;
    cleaned.push({
      childId: raw.child_id,
      displayName: resolveDisplayName(raw),
      firstName: raw.firstName,
      lastName: raw.lastName,
      nickname: raw.nickname,
      publicKeyJwk: raw.public_key_jwk ?? null,
    });
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
  window.dispatchEvent(new Event('aregoland-linked-children-updated'));
}

/** Cached `linked_children`-Liste. Leer wenn nichts gecacht oder Kind-Konto. */
export function loadLinkedChildren(): CachedLinkedChild[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is CachedLinkedChild =>
        !!c && typeof c.childId === 'string' && typeof c.displayName === 'string',
    );
  } catch {
    return [];
  }
}

/** True, wenn `childId` zur eigenen Verwalter-Liste gehört. */
export function isMyChild(childId: string): boolean {
  if (!childId) return false;
  return loadLinkedChildren().some((c) => c.childId === childId);
}

/** Anzeige-Name für ein verknüpftes Kind. Fällt auf `childId` zurück. */
export function getChildDisplayName(childId: string): string {
  const c = loadLinkedChildren().find((x) => x.childId === childId);
  return c?.displayName || childId;
}

/**
 * 368c: Verankerter Identitäts-Public-Key eines verknüpften Kindes aus dem Cache.
 * Quelle für die Ende-zu-Ende-Verschlüsselung von Verwalter-Freigaben. `null`,
 * wenn das Kind nicht im Cache ist oder der Cache noch keinen Schlüssel hält
 * (älterer Stand vor dem nächsten auth_ok-Refresh).
 */
export function getChildPublicKey(childId: string): JsonWebKey | null {
  const c = loadLinkedChildren().find((x) => x.childId === childId);
  return c?.publicKeyJwk ?? null;
}
