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
 *
 * 4026 (card 5 part 9): the rules — what still goes out, a member's view, the
 * distribution, the answer to `request_sync`, the founder's half of a report
 * and a withdrawal, who a message speaks for — run in the core's cards module
 * (part `absence`, `core/src/cards/day/absence.rs`). Stays here: the random
 * id and time of a new report, the local day, the relay event, the Haus
 * record and which identity and which devices act for the founder (card 6).
 *
 * 4460av/bg (cover 4460): the flow too — the placeholder skip, whom a pull,
 * a report and a withdrawal go to, the „Krank" consent, what an incoming
 * message does — asks the core (`core/src/cards/day/absence_flow.rs`). Stays
 * here: card 6's facts (which Haus is known, which devices are the
 * founder's and which acts) handed in, the sends, the change event and the
 * „storage full" error the screen shows.
 */

import type { MemberAbsenceStatus, AbsenceRelayMessage } from "@/app/types";
import { todayLocal } from "@/app/lib/calendar-grid";
import type { Space } from "@/app/lib/spaces-domain";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { whenCards } from "@/app/lib/core/app-core";
import { actDay, askDay } from "@/app/lib/day-core";
import {
  findAbsenceStatus,
  upsertAbsenceStatus,
  removeAbsenceStatus,
  replaceAbsencesForSpace,
  notifyAbsenceChanged,
} from "@/app/lib/member-absence";
import { actsForFounder, founderDeviceIds, isFounderDevice, isFounderSender } from "@/app/lib/founder-acting";

export { subscribeAbsenceChanged, notifyAbsenceChanged } from "@/app/lib/member-absence";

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
  // 4720c: „aregoland" is the house's placeholder member, no device (3886b) —
  // a relay to it waited „keine Leitung" on every start (#224/#226). 4460bg:
  // the core's rule (`absence_flow.rs`).
  if (!askDay<boolean>("absence", "relayTo", { target: targetUserId })) return;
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

// Noch relevante Abwesenheiten eines Hauses für die Verteilung: alles außer
// klar abgelaufenen mehrtägigen Meldungen (endDate vor heute). ZUKÜNFTIG
// datierte (Vormerkungen, startDate > heute) bleiben drin — sie dürfen durch
// das autoritative Ersetzen auf den Empfänger-Geräten nicht verloren gehen.
// Die heute-aktive Auswahl fürs Board macht die UI selbst (StatusTab).
export function relevantAbsences(spaceId: string, today: string): MemberAbsenceStatus[] {
  return askDay("absence", "relevant", { spaceId, today });
}

// Sicht für einen einzelnen Empfänger: Moderatoren (Gründer/Admin oder eine
// Custom-Rolle mit viewAbsenceDetails — die Regel aus StatusTab.tsx) bekommen
// alles, normale Mitglieder nur ihre eigenen Datensätze (gemeldet von oder über sie).
export function absenceViewForMember(space: Space, all: MemberAbsenceStatus[], memberId: string): MemberAbsenceStatus[] {
  return askDay("absence", "view", { space, all, memberId });
}

/**
 * The messages of {@link distributeAbsenceState}: one filtered view per
 * member with a device id, in member order — the founder's own devices too.
 */
export function absenceDistribution(
  spaceId: string,
  space: Space,
  senderId: string,
  today: string,
): { to: string; message: AbsenceRelayMessage }[] {
  return askDay("absence", "distribute", { spaceId, space, senderId, today });
}

// ── Verteilung (Gründer → alle Mitglieder, inkl. eigener weiterer Geräte) ──
export async function distributeAbsenceState(spaceId: string): Promise<void> {
  const space = loadSpace(spaceId);
  const identity = hausIdentity(spaceId); // 3301 (H5c): as the identity this Haus knows
  if (!space || !identity) return;
  // Nur der Gründer ist autoritativ und verteilt — 3510ab: das Gründer-Gerät,
  // das gerade handelt (`actsForFounder`), nicht jedes.
  if (!actsForFounder(space, identity)) return;
  await whenCards();
  // Empfänger sind ALLE Mitglieder inkl. des Gründers selbst: der Relay liefert
  // an alle verknüpften Geräte einer ID, so konvergieren auch die weiteren
  // Geräte des Gründers (Aras-Fall aus 189e: 6 Geräte, gleiche Sicht). Die
  // eingehende `sync`-Nachricht ersetzt nur lokal und verteilt nicht weiter —
  // also kein Echo-Loop, der Self-Sync ist idempotent.
  for (const { to, message } of absenceDistribution(spaceId, space, identity.deviceId, todayLocal())) {
    relayAbsence(identity.deviceId, to, message);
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
  // 3510ab: to every founder device the house knows — the one that is on
  // answers; a founder's second device asks the others too (not itself). The
  // targets are the core's (4460bg); card 6 names the founder's devices.
  if (!founderId || founderId === requesterId) return;
  await whenCards();
  const space = loadSpace(spaceId);
  const founderDevices = space ? founderDeviceIds(space) : null;
  for (const target of askDay<string[]>("absence", "pullTargets", { founderId, requesterId, founderDevices })) {
    relayAbsence(requesterId, target, { kind: "request_sync", spaceId, requesterId });
  }
}

// ── Mitglieds-Aktionen (aus der UI gerufen) ──
// Bin ich selbst der Gründer, schreibe ich autoritativ fort und verteile;
// sonst optimistisch lokal + Relay an den Gründer.
export async function reportAbsence(
  record: Omit<MemberAbsenceStatus, "id" | "reportedAt">,
): Promise<MemberAbsenceStatus> {
  // 4650: „Krank" never leaves without its consent for this report (the core's rule).
  if (!askDay<boolean>("absence", "sickConsented", { record })) throw new Error("absence_sick_unconsented");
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
  // 3510ab: the acting founder device distributes, any other sends it to every
  // founder device but this one (the core's route, 4460bg).
  await sendRoute(space, identity, { kind: "report", spaceId: record.spaceId, absence: full });
  return full;
}

export async function withdrawAbsence(spaceId: string, absenceId: string): Promise<void> {
  const existing = findAbsenceStatus(absenceId);
  removeAbsenceStatus(absenceId);
  const space = loadSpace(spaceId);
  const identity = hausIdentity(spaceId); // 3301 (H5c)
  if (!space || !identity) return;
  // 3510ab: to every founder device (but this one), as the report — only with
  // the stored record (the core's route, 4460bg).
  await sendRoute(space, identity, { kind: "withdraw", spaceId, absenceId, existing });
}

type Route = { do: "distribute" } | { do: "none" } | { do: "relay"; to: string[]; message: AbsenceRelayMessage };

/** A member's report or withdrawal: the core's route over card 6's facts, then sent. */
async function sendRoute(space: Space, identity: NonNullable<ReturnType<typeof hausIdentity>>, args: { kind: string; spaceId: string } & Record<string, unknown>): Promise<void> {
  const me = identity.deviceId;
  const route = askDay<Route>("absence", "route", { ...args, acts: actsForFounder(space, identity), founderDevices: founderDeviceIds(space), me });
  if (route.do === "distribute") await distributeAbsenceState(args.spaceId);
  else if (route.do === "relay") for (const target of route.to) relayAbsence(me, target, route.message);
}

// ── Gründer-seitige autoritative Schreib-Operationen ──
/**
 * The founder's half of a member's `report`: this Haus, a known type, a
 * start day, a member reporting for themselves or their child — and since
 * 4026 an id that is not somebody else's (the upsert replaces by id, so a
 * report under another's id wiped it). `null` refused (nothing stored),
 * `true` stored, `false` the store refused it.
 */
export function acceptAbsenceReport(space: Space, absence: MemberAbsenceStatus | undefined): boolean | null {
  return actDay("absence", "acceptReport", { space, absence });
}

/**
 * The founder's half of a member's `withdraw`: only the one who reported it
 * takes it back — `null` refused, `true` removed, `false` the store refused.
 */
export function applyAbsenceWithdraw(msg: Extract<AbsenceRelayMessage, { kind: "withdraw" }>): boolean | null {
  return actDay("absence", "withdraw", { msg });
}

/**
 * The founder's answer to a member's `request_sync`: that member's view, or
 * `null` when the requester is no member of the Haus.
 */
export function answerAbsenceSync(
  spaceId: string,
  space: Space,
  requesterId: string,
  myId: string,
  today: string,
): AbsenceRelayMessage | null {
  return askDay("absence", "answerSync", { spaceId, space, requesterId, myId, today });
}

/**
 * 2943 C10: The device id an absence relay message speaks for. The P2P handler
 * binds it to the transport peer before {@link handleAbsenceRelay} runs — a
 * peer must not report, withdraw or sync in somebody else's name.
 */
export function absenceRelayActor(msg: AbsenceRelayMessage): string {
  return askDay("absence", "actor", { msg });
}

/**
 * 3005q: does this message come from the one it speaks for? `peerId` is the
 * transport peer of the line it arrived on — see `bookingRelayFromPeer`.
 */
export function absenceRelayFromPeer(msg: AbsenceRelayMessage, peerId: string | null | undefined): boolean {
  return askDay("absence", "fromPeer", { msg, peerId });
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
  // 4026: the decisions run in the core's cards module.
  await whenCards();

  // 4460bg: what the message does is the core's (`relayPlan`): a sync only
  // from the founder (3510ab: any of his devices; from anyone while the Haus is
  // not known here), everything else only on a founder device. Card 6's facts
  // are asked once the core needs them.
  const space = loadSpace(msg.spaceId);
  let plan = askDay<{ do?: string; need?: true; facts?: string[] }>("absence", "relayPlan", { msg });
  if (plan.need) {
    const facts = msg.kind === "sync"
      ? { space: !!space, founderSender: space ? isFounderSender(space, msg.senderId) : false }
      : { space: !!space, founderDevice: space ? isFounderDevice(space, { deviceId: myId }) : false };
    plan = askDay("absence", "relayPlan", { msg, ...facts });
  }
  if (plan.do === "none" || !plan.do) return;

  // Mitglied-Seite: autoritativen Stand des Hauses übernehmen.
  if (plan.do === "replace" && msg.kind === "sync") {
    replaceAbsencesForSpace(msg.spaceId, msg.absences ?? []);
    return;
  }
  // The answer and the founder's half below need the Haus record.
  if (!space) return;

  if (plan.do === "answer" && msg.kind === "request_sync") {
    const reply = answerAbsenceSync(msg.spaceId, space, msg.requesterId, myId, todayLocal());
    if (reply) relayAbsence(myId, msg.requesterId, reply);
    return;
  }

  if (plan.do === "accept" && msg.kind === "report") {
    const stored = acceptAbsenceReport(space, msg.absence);
    if (stored === null) return;
    if (!stored) throw new Error("absence_storage_full");
    notifyAbsenceChanged();
    await distributeAbsenceState(msg.spaceId);
    return;
  }

  if (plan.do === "withdraw" && msg.kind === "withdraw") {
    const removed = applyAbsenceWithdraw(msg);
    if (removed === null) return;
    if (!removed) throw new Error("absence_storage_full");
    notifyAbsenceChanged();
    await distributeAbsenceState(msg.spaceId);
    return;
  }
}
