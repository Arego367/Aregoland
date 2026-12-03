/**
 * Member Absence Status — localStorage-Speicher für das Abwesenheits-/Status-
 * System (Modul 6.11).
 *
 * Aufgabe 189f: Der lokale Speicher ist die Render-Quelle, der gemeinsame Stand
 * wird gründer-autoritativ über das Space-Relay synchronisiert (absence-sync.ts).
 * Diese Datei kapselt nur das CRUD + die Queries auf den lokalen Spiegel und
 * meldet Änderungen über ein Change-Event, damit die UI nach eingehendem Sync
 * neu rendert.
 *
 * 4026 (card 5 part 9): the store runs in the core's cards module — this file
 * is its adapter. Stays here: the store key's declaration (its reach), the
 * change event and the „storage full" error. Before the module stands a call
 * throws `CoreNotReady`; the Spaces screen waits for it (`whenCards()`).
 */

import type { AbsenceStatusType, MemberAbsenceStatus } from "@/app/types";
import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";

const STATUS_KEY = localKey("aregoland_absence_statuses", {
  travels: "sender",
  how: "Der Gründer verteilt die Abwesenheits-Liste an jedes Mitglieds-Gerät, die eigenen weiteren eingeschlossen.",
});

// ── Change-Event (UI-Refresh nach eingehendem Sync) ──
// Spiegelt das booking-sync-Muster: CustomEvent für In-Tab, StorageEvent für
// Cross-Tab. StatusTab/SpacesScreen abonnieren und leiten die Liste neu ab.
export const ABSENCE_CHANGED_EVENT = "aregoland:absence-changed";

export function notifyAbsenceChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ABSENCE_CHANGED_EVENT));
}

export function subscribeAbsenceChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => handler();
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === STATUS_KEY || ev.key === null) handler();
  };
  window.addEventListener(ABSENCE_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ABSENCE_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

// ── CRUD ──
// 4026: the store and its rules run in the core's cards module (part
// `absence`, `core/src/cards/day/absence.rs`); this file asks it.

export function loadAbsenceStatuses(): MemberAbsenceStatus[] {
  return askDay("absence", "load", {});
}

/** The absence with this id, if one is stored. */
export function findAbsenceStatus(id: string): MemberAbsenceStatus | undefined {
  return askDay("absence", "find", { id });
}

/** Lay the whole list; `false` = the store refused it (nothing changed). */
export function writeAbsenceStatuses(statuses: MemberAbsenceStatus[]): boolean {
  return actDay("absence", "save", { statuses });
}

/** One record in by id (a record with that id is replaced); `false` = the store refused it. */
export function putAbsenceStatus(record: MemberAbsenceStatus): boolean {
  return actDay("absence", "put", { record });
}

/** Without the record of this id; `false` = the store refused it. */
export function dropAbsenceStatus(id: string): boolean {
  return actDay("absence", "drop", { id });
}

/**
 * One Haus's absences replaced by the founder's set (an incoming sync); the
 * other Häuser stay. `false` = the store refused it.
 */
export function placeAbsencesForSpace(spaceId: string, records: MemberAbsenceStatus[]): boolean {
  return actDay("absence", "replace", { spaceId, records });
}

/**
 * Ablegen — und laut werden, wenn das nicht geht (1445).
 *
 * Der ehrliche Schreibweg wirft nicht mehr, er MELDET. Hier muss trotzdem ein
 * Fehler fliegen: `SpacesScreen` fängt ihn am `reportAbsence(...).catch(...)`
 * und zeigt „Konnte nicht gespeichert werden. Vielleicht ist der Speicher
 * voll." Ohne den Wurf bekäme der Mensch die Bestätigung für eine Abwesenheit,
 * die nirgends steht (**P16**).
 */
function stored(ok: boolean): void {
  if (!ok) throw new Error("absence_storage_full");
  notifyAbsenceChanged();
}

// Aufgabe 189f: Einen kompletten (bereits mit id/reportedAt versehenen) Datensatz
// idempotent einfügen oder ersetzen — der Pfad für autoritativ vom Gründer
// übernommene bzw. per Relay eingegangene Meldungen.
export function upsertAbsenceStatus(record: MemberAbsenceStatus): void {
  stored(putAbsenceStatus(record));
}

export function removeAbsenceStatus(id: string): void {
  stored(dropAbsenceStatus(id));
}

// Aufgabe 189f: Das Abwesenheits-Set EINES Hauses komplett durch das
// autoritative Set ersetzen (eingehender Gründer-Sync). Meldungen anderer
// Häuser bleiben unangetastet — deckt auch Löschungen im betroffenen Haus ab.
export function replaceAbsencesForSpace(spaceId: string, records: MemberAbsenceStatus[]): void {
  stored(placeAbsencesForSpace(spaceId, records));
}

// ── Queries ──

export function getAbsencesBySpace(spaceId: string): MemberAbsenceStatus[] {
  return askDay("absence", "bySpace", { spaceId });
}

/** Begun by `date` and not ended before it. */
export function getActiveAbsences(spaceId: string, date: string): MemberAbsenceStatus[] {
  return askDay("absence", "active", { spaceId, date });
}

// ── What a report shows (4650) ──

/** The type a screen shows: „Krank" only with its consent, else no reason. */
export type ShownAbsenceType = AbsenceStatusType | "unstated";

/**
 * 4650 (Aras, Q706): „Krank" is a health datum and stands on the board only
 * when the reporter consented to it for this report (`sickConsentAt`). A
 * `sick` record without that stamp — from a version before the consent —
 * shows as plain „Abwesend".
 */
export function shownAbsenceType(a: Pick<MemberAbsenceStatus, "type" | "sickConsentAt">): ShownAbsenceType {
  return askDay("absence", "shownType", { absence: a }); // 4460bg: the core's rule
}

/** The i18n key of a shown type (`spaces.absenceTypeSick` …; the core's, 4460bg). */
export function absenceTypeLabelKey(type: ShownAbsenceType): string {
  return askDay("absence", "labelKey", { type });
}
