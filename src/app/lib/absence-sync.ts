/**
 * Absence-Sync (Aufgabe 189f, Modul 6.11) — gründer-autoritatives Sync der
 * Abwesenheits-/Status-Meldungen. 379d: läuft seit dem Server-Teardown rein P2P
 * über den DataChannel (kein Server-Relay `/absence-relay` mehr).
 *
 * Modell (analog booking-sync.ts, Variante C):
 *  - Der GRÜNDER eines Hauses (`Space.founderId`) hält die Wahrheit: die volle
 *    Abwesenheits-Liste des Hauses. Nur er nimmt Meldungen autoritativ an und
 *    verteilt den Stand. So sehen alle Geräte aller Mitglieder denselben Stand
 *    (war der Kern der Aras-Entscheidung in 189e: gleiche Sicht über alle
 *    eigenen Geräte).
 *  - Ein Mitglied meldet/zieht NUR seine eigene (bzw. als Verwalter die eines
 *    eigenen Kindes) Abwesenheit; die Aktion geht per Relay an den Gründer.
 *  - Der Gründer verteilt jedem Mitglied (inkl. sich selbst, für seine weiteren
 *    Geräte) die rollen-gefilterte Sicht zurück: Moderatoren die volle Liste
 *    (inkl. Notiz), normale Mitglieder NUR ihre eigenen Datensätze.
 *
 * Berechtigungs-Prüfung (war der Grund, warum der alte Relay in 189c gelöscht
 * wurde — siehe Aufgaben-Verlauf): der Gründer akzeptiert eine Meldung nur,
 * wenn (a) der Melder ein aktuelles Mitglied des Hauses ist und (b) der
 * Datensatz für ihn selbst bzw. ein als Kind ausgewiesenes Konto gilt
 * (`memberId === reportedBy` oder `childId === memberId`). Empfänger der
 * Verteilung kommen ausschließlich aus der lokalen Mitglieder-Liste des
 * Gründers — kein Push an beliebige fremde IDs (kein Inbox-Spam, vgl. 189c).
 *
 * Rest-Vertrauensgrenze: das Relay authentifiziert den Absender nicht
 * kryptografisch (gleiche Bauart wie booking-sync). Ein Angreifer, der eine
 * gültige Mitglieds-ID UND die Haus-ID kennt, könnte dem Gründer eine Meldung
 * unterschieben, die diesem Mitglied zugeschrieben wird. Das betroffene
 * Mitglied kann sie jederzeit zurückziehen. Die in 189c beschriebenen Lücken
 * (beliebige Haus-ID, beliebige Ziel-ID, Nicht-Mitglieds-Injektion) sind damit
 * geschlossen; echte Absender-Signatur bliebe eine spätere Härtung.
 */

import type { MemberAbsenceStatus, AbsenceRelayMessage, AbsenceStatusType } from "@/app/types";
import { todayLocal } from "@/app/lib/calendar-grid";
import { memberHasDevice } from "@/app/lib/spaces-domain";
import type { Space, SpaceMember } from "@/app/lib/spaces-domain";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { memberRoleList } from "@/app/lib/spaces-domain";
import {
  loadAbsenceStatuses,
  saveAbsenceStatuses,
  getAbsencesBySpace,
  upsertAbsenceStatus,
  removeAbsenceStatus,
  replaceAbsencesForSpace,
  notifyAbsenceChanged,
} from "@/app/lib/member-absence";
import { actsForFounder, founderDeviceIds, isFounderDevice, isFounderSender } from "@/app/lib/founder-acting";

export { subscribeAbsenceChanged, notifyAbsenceChanged } from "@/app/lib/member-absence";

const VALID_TYPES: readonly AbsenceStatusType[] = ["sick", "vacation", "homeoffice", "other"];

// ── P2P-Versand (379d) ──
// Seit dem Server-Teardown läuft der Abwesenheits-Sync rein P2P über den
// DataChannel (kein Server-Relay `/absence-relay` mehr). Wir feuern hier nur das
// `aregoland-send-absence-relay`-Event; use-calendar-sync-outbox.ts baut die
// 1:1-Verbindung zum Ziel auf, verschlüsselt E2E und reicht bei offline-Peer
// über die Absence-Outbox nach. Fire-and-forget wie zuvor; der nächste
// Sync-Tick (request_sync / distributeAbsenceState) holt verpasste Stände nach.
function relayAbsence(
  _myDeviceId: string,
  targetUserId: string,
  message: AbsenceRelayMessage,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("aregoland-send-absence-relay", {
    detail: { targetUserId, message },
  }));
}

// ── Lokale Space-Helfer ──
function loadSpace(spaceId: string): Space | null {
  try {
    const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
    return spaces.find((s: any) => s.id === spaceId) ?? null;
  } catch {
    return null;
  }
}

function isMember(space: Space, deviceId: string): boolean {
  return (space.members ?? []).some(m => memberHasDevice(m, deviceId));
}

// Moderator = Gründer/Admin ODER eine Custom-Rolle mit viewAbsenceDetails.
// Spiegelt die Sichtbarkeits-Regel aus StatusTab.tsx.
function isModerator(space: Space, member: SpaceMember | undefined): boolean {
  if (!member) return false;
  const roles = memberRoleList(member);
  if (roles.includes("founder") || roles.includes("admin")) return true;
  return (space.customRoles ?? []).some(
    (cr) => roles.includes(cr.name) && cr.permissions.viewAbsenceDetails,
  );
}

// Noch relevante Abwesenheiten eines Hauses für die Verteilung: alles außer
// klar abgelaufenen mehrtägigen Meldungen (endDate vor heute). ZUKÜNFTIG
// datierte (Vormerkungen, startDate > heute) bleiben drin — sie dürfen durch
// das autoritative Ersetzen auf den Empfänger-Geräten nicht verloren gehen.
// Die heute-aktive Auswahl fürs Board macht die UI selbst (StatusTab).
function relevantAbsences(spaceId: string): MemberAbsenceStatus[] {
  const today = todayLocal();
  return getAbsencesBySpace(spaceId).filter((s) => !s.endDate || s.endDate >= today);
}

// Sicht für einen einzelnen Empfänger: Moderatoren bekommen alles, normale
// Mitglieder nur ihre eigenen Datensätze (gemeldet von oder über sie).
function viewForMember(space: Space, all: MemberAbsenceStatus[], memberId: string): MemberAbsenceStatus[] {
  const member = (space.members ?? []).find(m => memberHasDevice(m, memberId));
  if (isModerator(space, member)) return all;
  return all.filter((a) => a.memberId === memberId || a.reportedBy === memberId);
}

// ── Verteilung (Gründer → alle Mitglieder, inkl. eigener weiterer Geräte) ──
export async function distributeAbsenceState(spaceId: string): Promise<void> {
  const space = loadSpace(spaceId);
  const identity = hausIdentity(spaceId); // 3301 (H5c): as the identity this Haus knows
  if (!space || !identity) return;
  // Nur der Gründer ist autoritativ und verteilt — 3510ab: das Gründer-Gerät,
  // das gerade handelt (`actsForFounder`), nicht jedes.
  if (!actsForFounder(space, identity)) return;
  const all = relevantAbsences(spaceId);
  // Empfänger sind ALLE Mitglieder inkl. des Gründers selbst: der Relay liefert
  // an alle verknüpften Geräte einer ID, so konvergieren auch die weiteren
  // Geräte des Gründers (Aras-Fall aus 189e: 6 Geräte, gleiche Sicht). Die
  // eingehende `sync`-Nachricht ersetzt nur lokal und verteilt nicht weiter —
  // also kein Echo-Loop, der Self-Sync ist idempotent.
  const recipients = (space.members ?? [])
    .map((m) => m.deviceId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  for (const memberId of recipients) {
    relayAbsence(identity.deviceId, memberId, {
      kind: "sync",
      spaceId,
      senderId: identity.deviceId,
      absences: viewForMember(space, all, memberId),
    });
  }
}

// ── Pull (Mitglied bittet den Gründer um den aktuellen Stand) ──
// Beim Öffnen eines Hauses gerufen, damit ein frisch synchronisiertes Gerät
// auch ohne neue Meldung den bestehenden Stand bekommt.
export async function requestAbsenceSyncFrom(
  founderId: string | undefined,
  spaceId: string,
  requesterId: string,
): Promise<void> {
  if (!founderId || founderId === requesterId) return;
  // 3510ab: to every founder device the house knows — the one that is on
  // answers; a founder's second device asks the others too (not itself).
  const space = loadSpace(spaceId);
  for (const target of space ? founderDeviceIds(space) : [founderId]) {
    if (target !== requesterId) relayAbsence(requesterId, target, { kind: "request_sync", spaceId, requesterId });
  }
}

// ── Mitglieds-Aktionen (aus der UI gerufen) ──
// Bin ich selbst der Gründer, schreibe ich autoritativ fort und verteile;
// sonst optimistisch lokal + Relay an den Gründer.
export async function reportAbsence(
  record: Omit<MemberAbsenceStatus, "id" | "reportedAt">,
): Promise<MemberAbsenceStatus> {
  const full: MemberAbsenceStatus = {
    ...record,
    id: crypto.randomUUID(),
    reportedAt: new Date().toISOString(),
  };
  // Lokal optimistisch speichern (sofortige eigene Sicht).
  upsertAbsenceStatus(full);
  const space = loadSpace(record.spaceId);
  const identity = hausIdentity(record.spaceId); // 3301 (H5c)
  if (!space || !identity) return full;
  if (actsForFounder(space, identity)) {
    await distributeAbsenceState(record.spaceId);
  } else {
    // 3510ab: to every founder device (but this one) — the acting one distributes.
    for (const target of founderDeviceIds(space)) {
      if (target !== identity.deviceId) relayAbsence(identity.deviceId, target, { kind: "report", spaceId: record.spaceId, absence: full });
    }
  }
  return full;
}

export async function withdrawAbsence(spaceId: string, absenceId: string): Promise<void> {
  const existing = loadAbsenceStatuses().find((a) => a.id === absenceId);
  removeAbsenceStatus(absenceId);
  const space = loadSpace(spaceId);
  const identity = hausIdentity(spaceId); // 3301 (H5c)
  if (!space || !identity) return;
  if (actsForFounder(space, identity)) {
    await distributeAbsenceState(spaceId);
  } else if (existing) {
    // 3510ab: to every founder device (but this one), as the report.
    for (const target of founderDeviceIds(space)) {
      if (target === identity.deviceId) continue;
      relayAbsence(identity.deviceId, target, {
        kind: "withdraw",
        spaceId,
        absenceId,
        reportedBy: existing.reportedBy,
      });
    }
  }
}

// ── Gründer-seitige autoritative Schreib-Operationen ──
function isAcceptableReport(space: Space, absence: MemberAbsenceStatus): boolean {
  if (absence.spaceId !== space.id) return false;
  if (!VALID_TYPES.includes(absence.type)) return false;
  if (!absence.startDate) return false;
  // (a) Melder muss aktuelles Mitglied sein.
  if (!isMember(space, absence.reportedBy)) return false;
  // (b) Nur für sich selbst oder ein als Kind ausgewiesenes Konto.
  const selfReport = absence.memberId === absence.reportedBy;
  const childReport = !!absence.childId && absence.memberId === absence.childId;
  return selfReport || childReport;
}

/**
 * 2943 C10: The device id an absence relay message speaks for. The P2P handler
 * binds it to the transport peer before {@link handleAbsenceRelay} runs — a
 * peer must not report, withdraw or sync in somebody else's name.
 */
export function absenceRelayActor(msg: AbsenceRelayMessage): string {
  switch (msg?.kind) {
    case "sync": return typeof msg.senderId === "string" ? msg.senderId : "";
    case "request_sync": return typeof msg.requesterId === "string" ? msg.requesterId : "";
    case "report": return typeof msg.absence?.reportedBy === "string" ? msg.absence.reportedBy : "";
    case "withdraw": return typeof msg.reportedBy === "string" ? msg.reportedBy : "";
    default: return "";
  }
}

/**
 * 3005q: does this message come from the one it speaks for? `peerId` is the
 * transport peer of the line it arrived on — see `bookingRelayFromPeer`.
 */
export function absenceRelayFromPeer(msg: AbsenceRelayMessage, peerId: string | null | undefined): boolean {
  const actor = absenceRelayActor(msg);
  return !!actor && !!peerId && actor === peerId;
}

// ── Eingehende Abwesenheits-Nachricht verarbeiten (P2P-Handler, 379d) ──
// Wird vom DataChannel-Empfang (use-p2p-handlers.ts → onAbsenceRelay) gerufen.
// 3005x: `receivingIdentity` as in `handleBookingRelay` — the own device id of
// the line it came in on; given, it must be the Haus identity, else nothing.
export async function handleAbsenceRelay(msg: AbsenceRelayMessage, receivingIdentity?: string | null): Promise<void> {
  const identity = hausIdentity(msg.spaceId); // 3301 (H5c): answered as the identity this Haus knows
  if (!identity) return;
  if (receivingIdentity !== undefined && receivingIdentity !== identity.deviceId) return;
  const myId = identity.deviceId;

  // Mitglied-Seite: autoritativen Stand des Hauses übernehmen.
  if (msg.kind === "sync") {
    const space = loadSpace(msg.spaceId);
    // Nur vom echten Gründer des Hauses akzeptieren (kein Fremd-Overwrite) —
    // 3510ab: von jedem seiner Geräte.
    if (space && !isFounderSender(space, msg.senderId)) return;
    replaceAbsencesForSpace(msg.spaceId, msg.absences ?? []);
    return;
  }

  // Alle übrigen Aktionen verarbeite ich nur, wenn ich ein Gerät des
  // Gründers bin (3510ab: jedes nimmt sie an; verteilen tut das handelnde).
  const space = loadSpace(msg.spaceId);
  if (!space || !isFounderDevice(space, { deviceId: myId })) return;

  if (msg.kind === "request_sync") {
    if (!isMember(space, msg.requesterId)) return;
    relayAbsence(myId, msg.requesterId, {
      kind: "sync",
      spaceId: msg.spaceId,
      senderId: myId,
      absences: viewForMember(space, relevantAbsences(msg.spaceId), msg.requesterId),
    });
    return;
  }

  if (msg.kind === "report") {
    if (!msg.absence || !isAcceptableReport(space, msg.absence)) return;
    upsertAbsenceStatus(msg.absence);
    await distributeAbsenceState(msg.spaceId);
    return;
  }

  if (msg.kind === "withdraw") {
    const existing = loadAbsenceStatuses().find((a) => a.id === msg.absenceId);
    // Nur der ursprüngliche Melder darf zurückziehen.
    if (!existing || existing.spaceId !== msg.spaceId || existing.reportedBy !== msg.reportedBy) return;
    saveAbsenceStatuses(loadAbsenceStatuses().filter((a) => a.id !== msg.absenceId));
    notifyAbsenceChanged();
    await distributeAbsenceState(msg.spaceId);
    return;
  }
}
