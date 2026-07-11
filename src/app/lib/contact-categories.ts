/**
 * Kreis-Zuordnung (Kontakt-Kategorien) — Chokepoint + Geräte-Sync.
 *
 * Die Kreise Familie/Freunde SIND die bestehenden Kontakt-Kategorien in
 * `aregoland_contact_categories` (Record<deviceId, string[]>) — kein
 * Parallel-Speicher. Dieses Modul bündelt alle Schreibzugriffe, stempelt je
 * Kontakt einen Änderungs-Zeitpunkt (`aregoland_contact_categories_at`) und
 * spiegelt die Zuordnung als Topf `contact_category` zwischen den eigenen
 * Geräten (LWW; rein P2P über den Daten-Verteiler, kein Server).
 *
 * Semantik: KEIN Eintrag = Anzeige-Default "friends" (Kontakte gelten ohne
 * Zutun als Freunde); ein explizit LEERER Eintrag `[]` heißt „bewusst in
 * keinem Kreis" und fällt nicht auf den Default zurück.
 */

import { registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";

/** Die zwei festen Kreise (weitere Kategorie-Werte der Menschen-Reiter bleiben daneben gültig). */
export type CircleId = "family" | "friends";
export const CIRCLE_IDS: readonly CircleId[] = ["family", "friends"];

const CATEGORIES_KEY = "aregoland_contact_categories";
const CATEGORIES_AT_KEY = "aregoland_contact_categories_at";
const POT_CONTACT_CATEGORY = "contact_category";

/** DOM-Event nach jeder Änderung (lokal wie ferngesynct) — UI lädt neu. */
export const CONTACT_CATEGORIES_EVENT = "aregoland-contact-categories-changed";

/** Wire-Form eines Topf-Eintrags (ein Kontakt = ein Eintrag). */
interface ContactCategoryEntry {
  deviceId: string;
  categories: string[];
  updatedAt: string;
}

function readMap(): Record<string, string[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(CATEGORIES_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, string[]>): void {
  try { localStorage.setItem(CATEGORIES_KEY, JSON.stringify(map)); } catch { /* Quota */ }
}

function readStamps(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(CATEGORIES_AT_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeStamps(stamps: Record<string, string>): void {
  try { localStorage.setItem(CATEGORIES_AT_KEY, JSON.stringify(stamps)); } catch { /* Quota */ }
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(CONTACT_CATEGORIES_EVENT)); } catch { /* noop */ }
}

/** Kompletter Kategorien-Stand (Lese-Helfer, Format unverändert zum Bestand). */
export function loadContactCategories(): Record<string, string[]> {
  return readMap();
}

export function getContactCategories(deviceId: string): string[] {
  return readMap()[deviceId] ?? [];
}

/** Setzt die Kategorien eines Kontakts (ersetzend), stempelt + verteilt auf die eigenen Geräte. */
export function setContactCategories(deviceId: string, categories: string[]): void {
  if (!deviceId) return;
  const clean = categories.filter((c) => typeof c === "string" && c.length > 0);
  const map = readMap();
  map[deviceId] = clean;
  writeMap(map);
  const updatedAt = new Date().toISOString();
  const stamps = readStamps();
  stamps[deviceId] = updatedAt;
  writeStamps(stamps);
  const entry: ContactCategoryEntry = { deviceId, categories: clean, updatedAt };
  syncUpsert(POT_CONTACT_CATEGORY, entry);
  notify();
}

/** Fügt eine Kategorie hinzu, falls sie fehlt — additiv, überschreibt keine bestehende Zuordnung. */
export function ensureContactCategory(deviceId: string, category: string): void {
  if (!deviceId || !category) return;
  const current = getContactCategories(deviceId);
  if (current.includes(category)) return;
  setContactCategories(deviceId, [...current, category]);
}

/** Kontakt entfernt: Zuordnung löschen + Löschung auf die eigenen Geräte verteilen. */
export function removeContactCategories(deviceId: string): void {
  if (!removeLocal(deviceId)) return;
  syncRemove(POT_CONTACT_CATEGORY, deviceId);
  notify();
}

/** Geräte-lokales Aufräumen (z.B. Tombstone-Prune läuft auf jedem Gerät selbst) — ohne Re-Broadcast. */
export function removeContactCategoriesLocal(deviceId: string): void {
  if (removeLocal(deviceId)) notify();
}

function removeLocal(deviceId: string): boolean {
  const map = readMap();
  const stamps = readStamps();
  if (!(deviceId in map) && !(deviceId in stamps)) return false;
  delete map[deviceId];
  delete stamps[deviceId];
  writeMap(map);
  writeStamps(stamps);
  return true;
}

// ── Empfangsseite (LWW, kein Re-Broadcast) ───────────────────────────────────

/**
 * Fern-Stand eines Kontakts übernehmen (Empfangsseite des Verteilers).
 * LWW gegen den lokalen Stempel: ein Bestands-Eintrag ohne Stempel zählt als
 * epoch — er verliert gegen jeden gestempelten Fern-Stand; existiert lokal GAR
 * nichts, wird auch ein ungestempelter Fern-Stand übernommen (Voll-Stand-
 * Backfill auf ein frisches Gerät). Gibt true zurück, wenn übernommen.
 */
export function applyIncomingContactCategories(entry: {
  deviceId?: unknown;
  categories?: unknown;
  updatedAt?: unknown;
}): boolean {
  if (!entry || typeof entry.deviceId !== "string" || !entry.deviceId) return false;
  if (!Array.isArray(entry.categories)) return false;
  const updatedAt = typeof entry.updatedAt === "string" ? entry.updatedAt : "";
  const map = readMap();
  const stamps = readStamps();
  const hasLocal = entry.deviceId in map || entry.deviceId in stamps;
  const localAt = Date.parse(stamps[entry.deviceId] ?? "") || 0;
  const remoteAt = Date.parse(updatedAt) || 0;
  if (hasLocal && localAt >= remoteAt) return false;
  map[entry.deviceId] = entry.categories.filter((c): c is string => typeof c === "string" && c.length > 0);
  writeMap(map);
  if (updatedAt) {
    stamps[entry.deviceId] = updatedAt;
    writeStamps(stamps);
  }
  notify();
  return true;
}

// ── Registrierung am Daten-Verteiler ─────────────────────────────────────────

let wired = false;

export function initContactCategoriesSync(): void {
  if (wired) return;
  wired = true;

  registerSyncPot<ContactCategoryEntry>({
    pot: POT_CONTACT_CATEGORY,
    idOf: (e) => e.deviceId,
    updatedAtOf: (e) => e.updatedAt ?? "",
    applyUpsert: (entry) => applyIncomingContactCategories(entry),
    applyRemove(id) {
      if (!removeLocal(id)) return false;
      notify();
      return true;
    },
    readState() {
      const map = readMap();
      const stamps = readStamps();
      return Object.keys(map).map((deviceId) => ({
        deviceId,
        categories: map[deviceId] ?? [],
        updatedAt: stamps[deviceId] ?? "",
      }));
    },
  });
}
