/**
 * Arego Chat — FSK-Schutzsystem
 *
 * Jedes Konto (Erwachsen wie Kind) startet mit FSK 0, nicht verifiziert — die
 * App ist von Anfang an dicht. Ohne Verifizierung sind soziale Features (Chats,
 * Spaces, Kontakte, World) gesperrt.
 *
 * Hochstufung (Aufgabe 369):
 *  - FSK 0 / 6: Der Verwalter wählt für sein Kind 0 oder 6 — OHNE EUDI
 *    (`applyGuardianFsk`, ausgelöst im FamilyTab). EUDI gibt es für Kinder noch
 *    nicht; 0 → 6 ist ein kleiner, ungefährlicher Schritt.
 *  - FSK 12 / 16 / 18: bleiben EUDI-pflichtig (Erwachsene über die EUDI-Karte,
 *    `applyAccountFsk`). Heute Mock-Hash, später echtes EUDI Wallet.
 */

export type FskLevel = 0 | 6 | 12 | 16 | 18;

export interface FskStatus {
  level: FskLevel;
  verified: boolean;
  verifiedAt: string | null;
  method: "eudi" | "parent" | "self" | null;
  eudiHash?: string | null;
}

const STORAGE_KEY = "aregoland_fsk";

/** Gesperrte Features bei unverifiziertem FSK-Status. */
export const FSK_LOCKED_FEATURES = ["menschen", "community", "world"] as const;

/** Erstellt den initialen FSK-Status (FSK 0, nicht verifiziert). */
export function initFsk(): FskStatus {
  const fsk: FskStatus = {
    level: 0,
    verified: false,
    verifiedAt: null,
    method: null,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(fsk));
  return fsk;
}

/** Laedt den FSK-Status. */
export function loadFsk(): FskStatus | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as FskStatus;
  } catch {
    return null;
  }
}

/** Speichert den FSK-Status. */
export function saveFsk(fsk: FskStatus): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(fsk));
  try { window.dispatchEvent(new CustomEvent("aregoland-fsk-updated", { detail: fsk })); } catch { /* SSR / no DOM */ }
}

/**
 * Aufgabe 36: Wendet einen kontoweit synchronisierten FSK-Wert an (nur Hochstufung).
 * Wird vom `account_fsk_synced`-Push eines anderen Geraets desselben Kontos
 * aufgerufen. Bestehende Felder (verifiedAt, method, eudiHash) bleiben erhalten.
 * Gibt true zurueck, wenn sich der lokale Wert geaendert hat.
 */
export function applyAccountFsk(level: number): boolean {
  if (![6, 12, 16, 18].includes(level)) return false;
  const current = loadFsk();
  if (current && current.level >= level) return false;
  const updated: FskStatus = {
    level: level as FskLevel,
    verified: true,
    verifiedAt: current?.verifiedAt ?? new Date().toISOString(),
    method: current?.method ?? "eudi",
    eudiHash: current?.eudiHash ?? null,
  };
  saveFsk(updated);
  return true;
}

/**
 * Aufgabe 369: Der Verwalter setzt FSK 0 oder 6 fürs Kind — OHNE EUDI. Wird beim
 * Kind angewendet, sobald die (Ende-zu-Ende verschlüsselte) Verwalter-Einstellung
 * der Kategorie `fsk` ankommt (siehe guardian-settings.ts). FSK 6 entsperrt die
 * sozialen Bereiche (verified, method "parent"); FSK 0 ist der dichte Default.
 * Höhere Stufen (12/16/18) laufen ausschließlich über EUDI (applyAccountFsk).
 */
export function applyGuardianFsk(level: 0 | 6): FskStatus {
  const current = loadFsk();
  const next: FskStatus = {
    level,
    verified: level === 6,
    verifiedAt: level === 6 ? (current?.verifiedAt ?? new Date().toISOString()) : null,
    method: level === 6 ? "parent" : null,
    eudiHash: current?.eudiHash ?? null,
  };
  saveFsk(next);
  return next;
}

/** Gibt true zurueck wenn der Nutzer verifiziert ist. */
export function isFskVerified(fsk: FskStatus | null): boolean {
  if (!fsk) return false; // Kein FSK-Status = nicht verifiziert → initFsk() aufrufen
  return fsk.verified;
}

/** Prueft ob ein bestimmtes Feature durch FSK gesperrt ist. */
export function isFeatureLocked(fsk: FskStatus | null, featureId: string): boolean {
  if (!fsk) return true; // Kein FSK-Status = alles gesperrt
  if (fsk.verified) return false;
  return (FSK_LOCKED_FEATURES as readonly string[]).includes(featureId);
}
