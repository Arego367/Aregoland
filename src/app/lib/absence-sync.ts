/**
 * Absence-Sync (Aufgabe 189f, Modul 6.11) — gründer-autoritatives Sync der
 * Abwesenheits-/Status-Meldungen über das Space-Relay (Server-Endpoint
 * /absence-relay).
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
import type { Space, SpaceMember } from "@/app/lib/spaces-domain";
import { loadIdentity } from "@/app/auth/identity";
import { memberRoleList } from "@/app/lib/spaces-domain";
import { sendAbsenceRelay } from "@/app/lib/spaces-api";
import { encryptAbsenceRelay } from "@/app/lib/absence-relay-crypto";
import {
  loadAbsenceStatuses,
  saveAbsenceStatuses,
  getAbsencesBySpace,
  upsertAbsenceStatus,
  removeAbsenceStatus,
  replaceAbsencesForSpace,
  notifyAbsenceChanged,
} from "@/app/lib/member-absence";

export { subscribeAbsenceChanged, notifyAbsenceChanged } from "@/app/lib/member-absence";

const VALID_TYPES: readonly AbsenceStatusType[] = ["sick", "vacation", "homeoffice", "other"];

// ── E2E-Relay (365a) ──
// Verschlüsselt die `AbsenceRelayMessage` für den Empfänger (1:1-libsignal, wie
// der Messenger) und postet nur den opaken Ciphertext-Envelope an den Server.
// `false`, wenn keine Session aufgebaut werden kann (Ziel ohne Pre-Key-Bundle)
// — fire-and-forget wie zuvor; der nächste Sync-Tick holt die Zustellung nach.
async function relayAbsence(
  myAregolandId: string,
  targetUserId: string,
  message: AbsenceRelayMessage,
): Promise<boolean> {
  const envelope = await encryptAbsenceRelay(myAregolandId, targetUserId, message);
  if (!envelope) return false;
  return sendAbsenceRelay(targetUserId, envelope);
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

function isMember(space: Space, aregolandId: string): boolean {
  return (space.members ?? []).some((m) => m.aregolandId === aregolandId);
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
  const today = new Date().toISOString().slice(0, 10);
  return getAbsencesBySpace(spaceId).filter((s) => !s.endDate || s.endDate >= today);
}

// Sicht für einen einzelnen Empfänger: Moderatoren bekommen alles, normale
// Mitglieder nur ihre eigenen Datensätze (gemeldet von oder über sie).
function viewForMember(space: Space, all: MemberAbsenceStatus[], memberId: string): MemberAbsenceStatus[] {
  const member = (space.members ?? []).find((m) => m.aregolandId === memberId);
  if (isModerator(space, member)) return all;
  return all.filter((a) => a.memberId === memberId || a.reportedBy === memberId);
}

// ── Verteilung (Gründer → alle Mitglieder, inkl. eigener weiterer Geräte) ──
export async function distributeAbsenceState(spaceId: string): Promise<void> {
  const space = loadSpace(spaceId);
  const identity = loadIdentity();
  if (!space || !identity) return;
  // Nur der Gründer ist autoritativ und verteilt.
  if (space.founderId !== identity.aregolandId) return;
  const all = relevantAbsences(spaceId);
  // Empfänger sind ALLE Mitglieder inkl. des Gründers selbst: der Relay liefert
  // an alle verknüpften Geräte einer ID, so konvergieren auch die weiteren
  // Geräte des Gründers (Aras-Fall aus 189e: 6 Geräte, gleiche Sicht). Die
  // eingehende `sync`-Nachricht ersetzt nur lokal und verteilt nicht weiter —
  // also kein Echo-Loop, der Self-Sync ist idempotent.
  const recipients = (space.members ?? [])
    .map((m) => m.aregolandId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  await Promise.all(
    recipients.map((memberId) =>
      relayAbsence(identity.aregolandId, memberId, {
        kind: "sync",
        spaceId,
        senderId: identity.aregolandId,
        absences: viewForMember(space, all, memberId),
      }).catch(() => false),
    ),
  );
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
  await relayAbsence(requesterId, founderId, { kind: "request_sync", spaceId, requesterId }).catch(() => false);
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
  const identity = loadIdentity();
  if (!space || !identity) return full;
  if (space.founderId === identity.aregolandId) {
    await distributeAbsenceState(record.spaceId);
  } else {
    await relayAbsence(identity.aregolandId, space.founderId, { kind: "report", spaceId: record.spaceId, absence: full }).catch(() => false);
  }
  return full;
}

export async function withdrawAbsence(spaceId: string, absenceId: string): Promise<void> {
  const existing = loadAbsenceStatuses().find((a) => a.id === absenceId);
  removeAbsenceStatus(absenceId);
  const space = loadSpace(spaceId);
  const identity = loadIdentity();
  if (!space || !identity) return;
  if (space.founderId === identity.aregolandId) {
    await distributeAbsenceState(spaceId);
  } else if (existing) {
    await relayAbsence(identity.aregolandId, space.founderId, {
      kind: "withdraw",
      spaceId,
      absenceId,
      reportedBy: existing.reportedBy,
    }).catch(() => false);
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

// ── Eingehende Relay-Nachricht verarbeiten (Inbox-Listener) ──
export async function handleAbsenceRelay(msg: AbsenceRelayMessage): Promise<void> {
  const identity = loadIdentity();
  if (!identity) return;
  const myId = identity.aregolandId;

  // Mitglied-Seite: autoritativen Stand des Hauses übernehmen.
  if (msg.kind === "sync") {
    const space = loadSpace(msg.spaceId);
    // Nur vom echten Gründer des Hauses akzeptieren (kein Fremd-Overwrite).
    if (space && space.founderId !== msg.senderId) return;
    replaceAbsencesForSpace(msg.spaceId, msg.absences ?? []);
    return;
  }

  // Alle übrigen Aktionen verarbeite ich nur, wenn ich der autoritative Gründer
  // des betroffenen Hauses bin.
  const space = loadSpace(msg.spaceId);
  if (!space || space.founderId !== myId) return;

  if (msg.kind === "request_sync") {
    if (!isMember(space, msg.requesterId)) return;
    await relayAbsence(myId, msg.requesterId, {
      kind: "sync",
      spaceId: msg.spaceId,
      senderId: myId,
      absences: viewForMember(space, relevantAbsences(msg.spaceId), msg.requesterId),
    }).catch(() => false);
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
