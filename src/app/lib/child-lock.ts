/**
 * FSK-Hardlock auf App-Ebene für Kinder-Konten (siehe Aufgabe 1021k).
 *
 * Regeln:
 * - FSK 0, 6 oder FSK 12 + is_child=true → Hard-Lock: nur guardians-genehmigte Kontakte sichtbar,
 *   kein Anfragen-Bereich, kein Add-Contact-Pfad, kein Anfragen-Modus-Toggle.
 * - FSK 16+ und Erwachsene: kein Hard-Lock auf App-Ebene.
 *
 * Verwalter-Genehmigung:
 * Ein Kontakt gilt als "guardians-genehmigt", sobald seine Aregoland-ID in
 * `aregoland_guardian_approved` steht. Dorthin landet er automatisch durch:
 * - family_contacts-Sync beim auth_ok (Verwalter+Geschwister)
 * - Verwalter-Inbox: Annehmen einer fremden Anfrage (siehe parent-inbox.ts)
 */

const IDENTITY_KEY = "aregoland_identity";
const FSK_KEY = "aregoland_fsk";
const APPROVED_KEY = "aregoland_guardian_approved";

interface IdentityShape {
  is_child?: boolean;
  accountType?: "child" | string;
}

interface FskShape {
  level?: number;
}

/** True wenn das aktuelle Konto ein Kind-Konto ist (is_child=true oder accountType=child). */
export function isChildAccount(): boolean {
  try {
    const id: IdentityShape = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}");
    return id.is_child === true || id.accountType === "child";
  } catch {
    return false;
  }
}

/** Aktuelles FSK-Level (Default 0 wenn nicht gesetzt). */
export function loadFskLevel(): number {
  try {
    const f: FskShape = JSON.parse(localStorage.getItem(FSK_KEY) ?? "{}");
    return typeof f.level === "number" ? f.level : 0;
  } catch {
    return 0;
  }
}

/** True wenn das Konto FSK-hardgelockt ist (Kind-Konto auf FSK 0, 6 oder 12). */
export function isChildLocked(): boolean {
  if (!isChildAccount()) return false;
  const lvl = loadFskLevel();
  return lvl === 0 || lvl === 6 || lvl === 12;
}

/** Liste der vom Verwalter genehmigten Kontakt-IDs. */
export function loadVerwalterApproved(): string[] {
  try {
    const raw = localStorage.getItem(APPROVED_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Markiert einen Kontakt als vom Verwalter genehmigt. Idempotent. */
export function markVerwalterApproved(aregolandId: string): void {
  if (!aregolandId) return;
  const list = loadVerwalterApproved();
  if (!list.includes(aregolandId)) {
    list.push(aregolandId);
    localStorage.setItem(APPROVED_KEY, JSON.stringify(list));
  }
}

/** Entfernt einen Kontakt aus der Verwalter-Genehmigt-Liste. */
export function unmarkVerwalterApproved(aregolandId: string): void {
  if (!aregolandId) return;
  const list = loadVerwalterApproved().filter((id) => id !== aregolandId);
  localStorage.setItem(APPROVED_KEY, JSON.stringify(list));
}

/** True wenn der Kontakt vom Verwalter genehmigt ist. */
export function isContactVerwalterApproved(aregolandId: string): boolean {
  return loadVerwalterApproved().includes(aregolandId);
}

/**
 * Filtert Menschen-Liste-Einträge für Kind-Konto-Hard-Lock:
 * - Personen: nur wenn vom Verwalter genehmigt
 * - Gruppen: nur wenn der Gruppen-/Raum-Eintrag in der genehmigten Liste steht
 *   (Gruppen-Mitgliedschaft wird vom Server kontrolliert — wenn die Gruppe lokal
 *   bekannt ist, gilt sie als genehmigt; trotzdem hier defensiv über Approved-Liste).
 * - Räume: bleiben sichtbar (Raum-Mitgliedschaft = Verwalter-Entscheidung beim Beitritt).
 *
 * Bei nicht-gelockten Konten: Liste unverändert.
 */
export function filterEntriesForChildLock<T extends { id: string; kind: string }>(
  entries: T[],
): T[] {
  if (!isChildLocked()) return entries;
  const approved = new Set(loadVerwalterApproved());
  return entries.filter((e) => {
    if (e.kind === "room") return true;
    return approved.has(e.id);
  });
}
