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
 *
 * 2943: the local setter (`setContactCategories`) had no caller and is gone;
 * this module now only takes over remote state, removes and mirrors removals.
 *
 * 3882a: the store and its rules run in the core (card 4,
 * `core/src/cards/people/categories.rs`: last write wins on the stamp, the
 * unstamped backfill, a refused write is no take-over); this file is the
 * adapter — the distributor registration, the mirrored removal and the
 * change event stay here.
 */

import { registerSyncPot, syncRemove, definePot } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

const CATEGORIES_KEY = localKey("aregoland_contact_categories", { travels: "pot", pot: "contact_category" });
const CATEGORIES_AT_KEY = localKey("aregoland_contact_categories_at", { travels: "pot", pot: "contact_category" });
const POT_CONTACT_CATEGORY = definePot<ContactCategoryEntry>("contact_category");

/** DOM-Event nach jeder Änderung (lokal wie ferngesynct) — UI lädt neu. */
export const CONTACT_CATEGORIES_EVENT = "aregoland-contact-categories-changed";

/** Wire-Form eines Topf-Eintrags (ein Kontakt = ein Eintrag). */
interface ContactCategoryEntry {
  deviceId: string;
  categories: string[];
  updatedAt: string;
}

// Declared here for the door list (card 0.78); the core names the keys itself.
void CATEGORIES_KEY;
void CATEGORIES_AT_KEY;

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(CONTACT_CATEGORIES_EVENT)); } catch { /* noop */ }
}

/** Kompletter Kategorien-Stand (Lese-Helfer, Format unverändert zum Bestand). */
export function loadContactCategories(): Record<string, string[]> {
  return JSON.parse(peopleAsk<string>("categories", { q: "map" })) as Record<string, string[]>;
}

/** Kategorie eines Kontakts ohne eigenen Eintrag (siehe Semantik oben). */
export const DEFAULT_CONTACT_CATEGORY = "friends";

/**
 * 2995 (4:P60): die Kategorien, die es wirklich gibt — „friends" (jeder Kontakt
 * ohne eigenen Eintrag) plus jede, die ein Kontakt trägt, plus `keep` (schon
 * gewählte, damit eine veraltete Wahl abgewählt werden kann). Eine feste Liste
 * böte Kategorien, in die kein Kontakt je kommen kann.
 */
export function knownContactCategoryIds(keep: readonly string[] = []): string[] {
  return JSON.parse(peopleAsk<string>("categories", { q: "known", keep: JSON.stringify(keep) })) as string[];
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

/** Nicht abgelegt ⇒ die Zuordnung steht noch, also auch keine Loesch-Notiz (1409f). */
function removeLocal(deviceId: string): boolean {
  return peopleAct<boolean>("categories", { op: "removeLocal", id: deviceId });
}

// ── Empfangsseite (LWW, kein Re-Broadcast) ───────────────────────────────────

/**
 * Fern-Stand eines Kontakts übernehmen (Empfangsseite des Verteilers): LWW
 * gegen den lokalen Stempel, ein ungestempelter Fern-Stand nur auf ein Gerät
 * ohne Eintrag (Voll-Stand-Backfill) — die Regel des Kerns. Gibt true zurück,
 * wenn übernommen.
 */
function applyIncomingContactCategories(entry: unknown): boolean {
  if (!peopleAct<boolean>("categories", { op: "apply", entry: JSON.stringify(entry ?? null) })) return false;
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
      return JSON.parse(peopleAsk<string>("categories", { q: "state" })) as ContactCategoryEntry[];
    },
  });
}
