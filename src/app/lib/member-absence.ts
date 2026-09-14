/**
 * Member Absence Status — localStorage-Speicher für das Abwesenheits-/Status-
 * System (Modul 6.11).
 *
 * Aufgabe 189f: Der lokale Speicher ist die Render-Quelle, der gemeinsame Stand
 * wird gründer-autoritativ über das Space-Relay synchronisiert (absence-sync.ts).
 * Diese Datei kapselt nur das CRUD + die Queries auf den lokalen Spiegel und
 * meldet Änderungen über ein Change-Event, damit die UI nach eingehendem Sync
 * neu rendert.
 */

import type { MemberAbsenceStatus } from "@/app/types";
import { writeLocal, localKey } from "@/app/lib/local-store";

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

export function loadAbsenceStatuses(): MemberAbsenceStatus[] {
  try {
    return JSON.parse(localStorage.getItem(STATUS_KEY) ?? "[]");
  } catch { return []; }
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
export function saveAbsenceStatuses(statuses: MemberAbsenceStatus[]): void {
  if (!writeLocal(STATUS_KEY, JSON.stringify(statuses))) {
    throw new Error("absence_storage_full");
  }
}

export function addAbsenceStatus(
  status: Omit<MemberAbsenceStatus, "id" | "reportedAt">,
): MemberAbsenceStatus {
  const all = loadAbsenceStatuses();
  const record: MemberAbsenceStatus = {
    ...status,
    id: crypto.randomUUID(),
    reportedAt: new Date().toISOString(),
  };
  all.push(record);
  saveAbsenceStatuses(all);
  notifyAbsenceChanged();
  return record;
}

// Aufgabe 189f: Einen kompletten (bereits mit id/reportedAt versehenen) Datensatz
// idempotent einfügen oder ersetzen — der Pfad für autoritativ vom Gründer
// übernommene bzw. per Relay eingegangene Meldungen.
export function upsertAbsenceStatus(record: MemberAbsenceStatus): void {
  const all = loadAbsenceStatuses().filter((s) => s.id !== record.id);
  all.push(record);
  saveAbsenceStatuses(all);
  notifyAbsenceChanged();
}

export function removeAbsenceStatus(id: string): void {
  const all = loadAbsenceStatuses().filter((s) => s.id !== id);
  saveAbsenceStatuses(all);
  notifyAbsenceChanged();
}

// Aufgabe 189f: Das Abwesenheits-Set EINES Hauses komplett durch das
// autoritative Set ersetzen (eingehender Gründer-Sync). Meldungen anderer
// Häuser bleiben unangetastet — deckt auch Löschungen im betroffenen Haus ab.
export function replaceAbsencesForSpace(spaceId: string, records: MemberAbsenceStatus[]): void {
  const others = loadAbsenceStatuses().filter((s) => s.spaceId !== spaceId);
  saveAbsenceStatuses([...others, ...records.filter((r) => r.spaceId === spaceId)]);
  notifyAbsenceChanged();
}

// ── Queries ──

export function getAbsencesBySpace(spaceId: string): MemberAbsenceStatus[] {
  return loadAbsenceStatuses().filter((s) => s.spaceId === spaceId);
}

export function getActiveAbsences(spaceId: string, date: string): MemberAbsenceStatus[] {
  return getAbsencesBySpace(spaceId).filter((s) => {
    if (s.startDate > date) return false;
    if (s.endDate && s.endDate < date) return false;
    return true;
  });
}
