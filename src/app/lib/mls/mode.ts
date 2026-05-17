// 1215: Mode-Decision für die Raum-Verschlüsselung. Räume haben zwei mögliche
// Protokoll-Pfade: Sender Keys (libsignal + AES-GCM-Channel-Key, heute live)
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

export type EncryptionMode = 'sender-keys' | 'mls';

export interface SpaceLike {
  members?: { aregolandId: string }[];
  encryptionProtocol?: EncryptionMode;
}

function memberCount(space: SpaceLike): number {
  return space.members?.length ?? 0;
}

/** Was *sollte* der Raum benutzen, gegeben Mitgliederzahl und Schwelle?
 *  Foundation-Helper — gibt das Soll zurück. Ist nicht zwingend das Ist
 *  (siehe `getActiveEncryptionMode`). */
export function getDesiredEncryptionMode(
  space: SpaceLike,
  threshold: number = getMlsThreshold(),
): EncryptionMode {
  if (space.encryptionProtocol === 'mls') return 'mls';
  if (space.encryptionProtocol === 'sender-keys') return 'sender-keys';
  return memberCount(space) >= threshold ? 'mls' : 'sender-keys';
}

/** Was läuft *tatsächlich* im Raum? Foundation 1215: bis die Voll-Impl landet,
 *  ist Active immer Sender Keys — auch wenn Desired bereits 'mls' wäre. So
 *  bleibt der Wire-Pfad heute auf dem heutigen Sender-Keys-Code, ohne dass
 *  Räume in einen unfertigen MLS-Pfad rutschen. Sobald Voll-Impl landet:
 *  `space.encryptionProtocol === 'mls'` heißt Bootstrap abgeschlossen → MLS
 *  ist aktiv. */
export function getActiveEncryptionMode(space: SpaceLike): EncryptionMode {
  return space.encryptionProtocol === 'mls' ? 'mls' : 'sender-keys';
}

/** Sind Desired und Active gleich? Wenn nein, ist ein Switch fällig (Bootstrap
 *  bei sender-keys → mls). Foundation 1215: gibt heute schon korrekt true/false
 *  zurück; Switch-Auslösung selbst gehört in die Voll-Impl. */
export function isEncryptionSwitchPending(
  space: SpaceLike,
  threshold: number = getMlsThreshold(),
): boolean {
  return getDesiredEncryptionMode(space, threshold) !== getActiveEncryptionMode(space);
}
