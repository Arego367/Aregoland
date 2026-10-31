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

import type { RemovedSpaceMember, SpaceMember } from '@/app/lib/spaces-domain';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

// 4010e: both reckonings run on the core (`core/src/cards/house/member_records.rs`,
// card 6 6.141 part 3e) — the guards run in each of them.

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
 * Teilt die Mitglieder in „so lange nicht mehr hier" und „kein Lebenszeichen
 * bekannt" — beides ohne die geschützten Personen (der Gründer, Feld UND
 * Rolle, und das eigene Gerät; 1617: die Erbfolge ist ausgebaut). Längste
 * Stille zuerst.
 *
 * `thresholdDays` ist ein ANSICHTS-Filter: er entscheidet nur, wer im Blatt
 * auftaucht, nie was passiert.
 */
export function collectCleanupCandidates(args: {
  members: readonly SpaceMember[];
  thresholdDays: number;
  nowMs?: number;
} & GuardArgs): CleanupCandidates {
  return houseRoles('collectCleanupCandidates', { args: T(args) });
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
 *   die abgeleitete Primär-Rolle — `roles` ist die Wahrheit, und der signierte
 *   Rollen-Nachweis trüge sonst die alten Rollen.
 * - **Entfernen:** aus dem Roster raus PLUS Entfernungs-Tombstone
 *   (`addRemovedMember`) — ohne ihn brächte der Union-Merge die Person zurück.
 * - `updatedAt` wird bei jeder Herabstufung frisch gesetzt: das ist der
 *   LWW-Anker des Roster-Merges.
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
  return houseRoles('applyMemberCleanup', { args: T(args) });
}
