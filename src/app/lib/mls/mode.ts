// 1215: Mode-Decision für die Raum-Verschlüsselung. Räume haben zwei mögliche
// Protokoll-Pfade: Sender Keys (Olm + AES-GCM-Channel-Key, heute live)
// oder MLS (RFC 9420, ts-mls — Foundation 1215, Voll-Impl in Folgeaufgabe).
//
// Drei Zustände pro Raum:
//   * `encryptionProtocol === 'sender-keys'` → gelockt auf Sender Keys
//   * `encryptionProtocol === 'mls'`         → gelockt auf MLS (Bootstrap fertig)
//   * undefined                              → ungelockt (Bestandsräume,
//     Default für Neuanlage) — Decision wird aus Mitgliederzahl + Schwelle
//     abgeleitet
//
// „Bestehende Räume werden nicht zwangsmigriert" (Aufgabe 1215): Bestandsräume
// haben kein Lock-Feld → bleiben auf Sender Keys, solange sie unter der
// Schwelle liegen. Wachsen sie darüber, schlägt `getDesiredEncryptionMode`
// MLS vor; die Voll-Impl löst dann den Bootstrap aus und setzt `mls` als Lock.

import { getMlsThreshold } from './threshold';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
/*
 * 4018a: which protocol a house wants and runs is the core's (`core/src/cards/house/mls_group.rs`, card 6 6.141 part 11).
 * Only the members the rule reads cross: a house may carry its whole chat.
 */

/** The part of a house the rules read (`null`/`undefined` cross as they are and throw as the web did). */
function slim(space: SpaceLike & { founderId?: string }): unknown {
  return space == null ? space : { founderId: space.founderId, members: space.members, encryptionProtocol: space.encryptionProtocol };
}

export type EncryptionMode = 'sender-keys' | 'mls';

export interface SpaceLike {
  members?: { deviceId: string }[];
  encryptionProtocol?: EncryptionMode;
}

/** Was *sollte* der Raum benutzen, gegeben Mitgliederzahl und Schwelle?
 *  Foundation-Helper — gibt das Soll zurück. Ist nicht zwingend das Ist
 *  (siehe `getActiveEncryptionMode`). */
export { slim as slimForMlsRules };

export function getDesiredEncryptionMode(
  space: SpaceLike,
  threshold: number = getMlsThreshold(),
): EncryptionMode {
  return houseRoles<EncryptionMode>('desiredEncryptionMode', { space: T(slim(space)), threshold: T(threshold) });
}

/** Was läuft *tatsächlich* im Raum? Foundation 1215: bis die Voll-Impl landet,
 *  ist Active immer Sender Keys — auch wenn Desired bereits 'mls' wäre. So
 *  bleibt der Wire-Pfad heute auf dem heutigen Sender-Keys-Code, ohne dass
 *  Räume in einen unfertigen MLS-Pfad rutschen. Sobald Voll-Impl landet:
 *  `space.encryptionProtocol === 'mls'` heißt Bootstrap abgeschlossen → MLS
 *  ist aktiv. */
export function getActiveEncryptionMode(space: SpaceLike): EncryptionMode {
  return houseRoles<EncryptionMode>('activeEncryptionMode', { space: T(slim(space)) });
}

/** Sind Desired und Active gleich? Wenn nein, ist ein Switch fällig (Bootstrap
 *  bei sender-keys → mls). Foundation 1215: gibt heute schon korrekt true/false
 *  zurück; Switch-Auslösung selbst gehört in die Voll-Impl. */
export function isEncryptionSwitchPending(
  space: SpaceLike,
  threshold: number = getMlsThreshold(),
): boolean {
  // 5986h: the comparison is the core's too (`core/src/cards/house/mls_small.rs`).
  return houseRoles<boolean>('encryptionSwitchPending', { space: T(slim(space)), threshold: T(threshold) });
}
