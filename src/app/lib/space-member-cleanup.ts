/**
 * Inaktive Mitglieder aufräumen — Auswahl und Anwendung.
 *
 * Aras' Vorgabe (Deckblatt 903): Der Gründer sieht am Lebenszeichen
 * ([[6.81]], `space-member-seen.ts`), wer seit Monaten nicht mehr da war, und
 * räumt in EINEM Zug auf — pro Person entweder auf Gast herabstufen oder ganz
 * entfernen. „uns ist doch egal" — ob das Konto gelöscht oder nur still ist,
 * spielt fürs Haus keine Rolle: die Folge ist dieselbe und mild, wer
 * zurückkommt tritt neu bei.
 *
 * ZWEI HARTE REGELN, die dieses Modul durchsetzt:
 *
 * 1. **Nichts passiert von allein.** Es gibt hier keine Frist, die von selbst
 *    zuschlägt, und keinen Hintergrund-Lauf. Der Zeitraum ist ein reiner
 *    ANSICHTS-Filter; die Entscheidung trifft für jede Person ein Mensch.
 * 2. **Gründer und Erbfolge sind unantastbar.** Beide Funktionen filtern sie
 *    heraus — die Auswahl-Funktion, damit sie gar nicht erst angeboten werden,
 *    UND die Anwenden-Funktion, damit eine (falsch aufgebaute oder veraltete)
 *    Entscheidungs-Liste sie auch dann nicht trifft. Ein Haus ohne Gründer und
 *    ohne Erben hat niemanden mehr, der es verwalten kann; das darf kein
 *    Aufräumen nebenbei anrichten.
 *
 * „Kein Lebenszeichen bekannt" ist AUSDRÜCKLICH NICHT „inaktiv" — es heißt
 * „wir wissen es nicht" (Bestands-Mitglied von vor der Einführung, oder ein
 * Stempel, der uns noch nicht erreicht hat). Darum kommen diese Mitglieder in
 * einen EIGENEN Topf (`unknown`) und nie in den Zeitraum-Filter: sonst stünde
 * am Tag der Einführung das ganze Haus als „seit Ewigkeiten inaktiv" da und
 * ein Klick räumte es leer.
 */

import {
  addRemovedMember,
  type RemovedSpaceMember,
  type SpaceMember,
  type SpaceRole,
} from '@/app/lib/spaces-domain';
import { daysSinceLastSeen } from '@/app/lib/space-member-seen';

/** Was mit einer Person passieren soll. `keep` = nichts (Vorgabe). */
export type CleanupAction = 'keep' | 'guest' | 'remove';

/** Die im Aufräum-Blatt anwählbaren Zeiträume (reiner Ansichts-Filter). */
export const CLEANUP_THRESHOLD_DAYS = [90, 180, 365] as const;
export type CleanupThresholdDays = (typeof CLEANUP_THRESHOLD_DAYS)[number];

export interface CleanupCandidates {
  /** Lebenszeichen vorhanden UND älter als der gewählte Zeitraum. */
  inactive: SpaceMember[];
  /** Gar kein Lebenszeichen bekannt — „wissen wir nicht", nicht „inaktiv". */
  unknown: SpaceMember[];
  /**
   * Wie viele Mitglieder in einem der beiden Töpfe gelandet WÄREN, aber
   * geschützt sind (Gründer, eigenes Gerät). Nur diese zählen — sonst meldete
   * ein Haus mit fünf geschützten Mitgliedern dauernd „5 übersprungen".
   */
  protectedCount: number;
}

interface GuardArgs {
  founderId?: string;
  /** Das eigene Gerät — man räumt sich nicht selbst weg. */
  selfDeviceId?: string;
}

/**
 * Die Menge der Geräte-IDs, die ein Aufräumen NIE anfassen darf.
 *
 * Neben `founderId` zählt auch jedes Mitglied, das die `founder`-Rolle trägt:
 * `founderId` ist ein einzelnes Feld, das ein eingehender Sync setzt — die
 * Rolle am Roster ist der zweite, unabhängige Anker (gleiche Haltung wie der
 * Tombstone-Guard in `mergeSpaceRoster`).
 */
function guardedIds(members: readonly SpaceMember[], args: GuardArgs): Set<string> {
  const guarded = new Set<string>();
  if (args.founderId) guarded.add(args.founderId);
  if (args.selfDeviceId) guarded.add(args.selfDeviceId);
  // 1617: Hier stand zusätzlich die Erbfolge (`Space.heirOrder`). Sie ist
  // ersatzlos ausgebaut — geschützt sind seitdem der Gründer (Feld UND Rolle)
  // und das eigene Gerät.
  for (const m of members) {
    if (m?.role === 'founder' || (Array.isArray(m?.roles) && m.roles.includes('founder'))) {
      guarded.add(m.deviceId);
    }
  }
  return guarded;
}

/**
 * Teilt die Mitglieder in „so lange nicht mehr hier" und „kein Lebenszeichen
 * bekannt" — beides ohne die geschützten Personen.
 *
 * `thresholdDays` ist ein ANSICHTS-Filter: er entscheidet nur, wer im Blatt
 * auftaucht, nie was passiert.
 */
export function collectCleanupCandidates(args: {
  members: readonly SpaceMember[];
  thresholdDays: number;
  nowMs?: number;
} & GuardArgs): CleanupCandidates {
  const nowMs = args.nowMs ?? Date.now();
  const guarded = guardedIds(args.members, args);
  const inactive: SpaceMember[] = [];
  const unknown: SpaceMember[] = [];
  let protectedCount = 0;
  for (const m of args.members) {
    if (!m?.deviceId) continue;
    const days = daysSinceLastSeen(m, nowMs);
    const wouldList = days === null || days >= args.thresholdDays;
    if (!wouldList) continue;
    if (guarded.has(m.deviceId)) { protectedCount++; continue; }
    if (days === null) unknown.push(m); else inactive.push(m);
  }
  // Längste Stille zuerst — das ist die Reihenfolge, in der ein Gründer schaut.
  inactive.sort((a, b) => (daysSinceLastSeen(b, nowMs) ?? 0) - (daysSinceLastSeen(a, nowMs) ?? 0));
  return { inactive, unknown, protectedCount };
}

export interface CleanupResult {
  members: SpaceMember[];
  removedMembers: RemovedSpaceMember[];
  /** Wer herabgestuft wurde (für Rollen-Nachweis + Sync an die Betroffenen). */
  guestIds: string[];
  /** Wer entfernt wurde (für Sender-Key-Rotation + MLS-Abgleich). */
  removedIds: string[];
}

/**
 * Wendet die Entscheidungen auf den Roster an — reine Rechnung, kein Speichern
 * und kein Senden.
 *
 * - **Gast:** die Rollen-Liste wird auf GENAU `['guest']` gesetzt, nicht nur
 *   die abgeleitete Primär-Rolle. `roles` ist die Wahrheit (`memberRoleList`,
 *   `normalizeMemberRoles` leitet `role` daraus ab) — wer nur `role` setzt,
 *   dessen Herabstufung dreht das nächste Laden zurück, und der signierte
 *   Rollen-Nachweis trüge die alten Rollen. Zweit-Rollen fallen dabei bewusst
 *   weg: „auf Gast runterstufen" heißt Gast, nicht „Gast und weiterhin Lehrer".
 * - **Entfernen:** aus dem Roster raus PLUS Entfernungs-Tombstone
 *   (`addRemovedMember`) — ohne ihn wäre die Entfernung im Sync nur als
 *   Abwesenheit codiert und der Union-Merge brächte die Person zurück.
 * - `updatedAt` wird bei jeder Herabstufung frisch gesetzt: das ist der
 *   LWW-Anker des Roster-Merges, ohne ihn verliert die Änderung gegen jeden
 *   Peer-Stand mit jüngerem Eintrag.
 *
 * Die Schutz-Guards laufen hier ERNEUT (nicht nur in der Auswahl): eine
 * Entscheidungs-Liste kommt aus der Oberfläche und kann veraltet sein.
 */
export function applyMemberCleanup(args: {
  members: readonly SpaceMember[];
  removedMembers?: readonly RemovedSpaceMember[];
  decisions: Readonly<Record<string, CleanupAction>>;
  nowMs?: number;
} & GuardArgs): CleanupResult {
  const nowMs = args.nowMs ?? Date.now();
  const stamp = new Date(nowMs).toISOString();
  const guarded = guardedIds(args.members, args);
  const guestIds: string[] = [];
  const removedIds: string[] = [];

  const members: SpaceMember[] = [];
  for (const m of args.members) {
    const action = m?.deviceId && !guarded.has(m.deviceId) ? args.decisions[m.deviceId] : undefined;
    if (action === 'remove') { removedIds.push(m.deviceId); continue; }
    if (action === 'guest') {
      guestIds.push(m.deviceId);
      members.push({ ...m, role: 'guest' as SpaceRole, roles: ['guest'], updatedAt: stamp });
      continue;
    }
    members.push(m);
  }

  let removedMembers: RemovedSpaceMember[] = [...(args.removedMembers ?? [])];
  for (const id of removedIds) removedMembers = addRemovedMember(removedMembers, id, stamp);

  return { members, removedMembers, guestIds, removedIds };
}
