/**
 * Anruf-Ziele über mehrere Geräte — Multi-Device Phase 3 (Aufgabe 506).
 *
 * Heute geht ein 1:1-Anruf an GENAU EINE Pair-Room `sort([meinGerät, kontaktGerät])`
 * — es klingelt nur das eine bekannte (Haupt-)Gerät der Gegenseite. Damit ALLE
 * Geräte des Kontakts klingeln, fächert der Anrufer den Ruf über jede Geräte-ID aus
 * der vom Kontakt geteilten Geräte-Liste auf (Phase 2, {@link contact-device-rosters}):
 * eine eigene Pair-Room — und damit eine eigene WebRTC-Aushandlung — pro Ziel-Gerät.
 *
 * Dieses Modul ist die Grundlage des Fan-outs: es liefert die Ziel-Geräte samt ihrer
 * Pair-Rooms und stellt sicher, dass die Signaling-/P2P-Verbindung zu jedem Ziel-Gerät
 * steht (lazy mesh) — der eigentliche Ruf-Fan-out (first-answer-wins über die Ziele)
 * baut darauf auf.
 *
 * Die Pro-Gerät-Verschlüsselung (ECDH/Signal) macht der bestehende Pair-Room-Apparat
 * im {@link p2p-manager} selbst: jede Ziel-Room handelt ihre eigene geprüfte Session
 * aus. Hier wird daher KEIN Public-Key durchgereicht — nur die Geräte-IDs und ihre
 * Rooms.
 *
 * EISERNE REGEL: Der Server vermittelt nur (Signaling/Presence); die Geräte-Liste
 * stammt P2P vom Kontakt, nichts davon liegt auf dem Server.
 */

import { deriveRoomId } from "@/app/auth/share";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { getPersonDevices } from "@/app/lib/person-identity";
import { getGuardianTargetDeviceIds } from "@/app/lib/signal/guardian-targets";

/** Ein einzelnes Anruf-Ziel: ein Gerät der Gegenseite + die Pair-Room dorthin. */
export interface CallTarget {
  /** Geräte-ID des Ziel-Geräts der Gegenseite. */
  deviceId: string;
  /** Pair-Room `sort([meinGerät, Ziel-Gerät])` — eine WebRTC-Aushandlung je Room. */
  roomId: string;
  /** Hauptgerät-Marker der Gegenseite (aus der geteilten Liste). */
  isMain: boolean;
  /** Das bereits in `contacts` bekannte Gerät (die Pair-Room des offenen Chats). */
  isKnown: boolean;
}

/**
 * Alle Anruf-Ziele für einen Kontakt: ein Eintrag je Gerät aus seiner geteilten
 * Geräte-Liste, PLUS dem bereits bekannten (Haupt-)Gerät `contactDeviceId`. Das
 * bekannte Gerät ist IMMER dabei — auch wenn (noch) keine Liste geteilt wurde; dann
 * ist es das einzige Ziel und der Fan-out fällt exakt auf das heutige Verhalten
 * zurück. Dedupe über die Geräte-ID. Das eigene Gerät (`myDeviceId`) wird nie zum
 * Ziel (man ruft sich nicht selbst an).
 *
 * Reihenfolge: das bekannte Gerät zuerst (stabiler Vorrang fürs UI / die
 * Primär-Verbindung), danach die übrigen Geräte in Listen-Reihenfolge.
 */
export function resolveCallTargets(myDeviceId: string, contactDeviceId: string): CallTarget[] {
  const seen = new Set<string>();
  const targets: CallTarget[] = [];

  const add = (deviceId: string, isMain: boolean, isKnown: boolean) => {
    if (!deviceId || deviceId === myDeviceId || seen.has(deviceId)) return;
    seen.add(deviceId);
    targets.push({ deviceId, roomId: deriveRoomId(myDeviceId, deviceId), isMain, isKnown });
  };

  // Das bekannte Gerät immer zuerst (= heutige Pair-Room des Chats).
  add(contactDeviceId, false, true);
  for (const d of getContactDevices(contactDeviceId)) {
    add(d.deviceId, d.isMain === true, d.deviceId === contactDeviceId);
  }
  // 538o: Zusätzlich ALLE Geräte der PERSON (Union über alle geteilten Listen). So
  // klingelt der Anruf auch dann auf jedem Gerät der Person, wenn unter DIESER
  // bekannten ID (noch) keine Liste empfangen wurde, ein anderes Gerät der Person
  // seine Liste aber geteilt hat — robust für „6 Geräte, alle online".
  for (const d of getPersonDevices(contactDeviceId)) {
    add(d.deviceId, d.isMain, d.deviceId === contactDeviceId);
  }
  // 635 (Schicht 1): server-aufgelöste LEBENDE Verwalter-/Kind-Geräte zusätzlich
  // einspeisen (Presence für eine berechtigte, server-autoritative Beziehung). Heilt
  // #25 ohne Neu-Koppeln: wandert die lebende Identität der Person auf ein anderes
  // Gerät, ist der eingefrorene Kontakt allein tot — der aufgelöste Verbund nicht.
  // Leer für normale Kontakte (der Server liefert dort nichts), also kein
  // Verhaltenswechsel außerhalb der Verwalter-Beziehung.
  for (const id of getGuardianTargetDeviceIds(contactDeviceId)) {
    add(id, false, id === contactDeviceId);
  }
  return targets;
}

/**
 * Stellt sicher, dass die Signaling-/P2P-Verbindung zu jedem Ziel-Gerät steht
 * (lazy mesh) — Voraussetzung dafür, dass ein an die Ziel-Room gesendeter Anruf-Offer
 * dort auch einen Zuhörer findet. `connect` ist idempotent (P2PManager.connect): eine
 * bereits stehende Verbindung bleibt unangetastet, eine fehlende wird aufgebaut.
 */
export function ensureCallTargetsConnected(
  connect: (roomId: string) => void,
  targets: CallTarget[],
): void {
  for (const t of targets) connect(t.roomId);
}

/**
 * Ob ein Kontakt überhaupt mehr als ein Gerät hat (geteilte Liste mit Zusatz-Geräten).
 * Nur dann ist ein echter Fan-out nötig; sonst bleibt der Einzel-Geräte-Pfad.
 */
export function hasMultipleDevices(myDeviceId: string, contactDeviceId: string): boolean {
  return resolveCallTargets(myDeviceId, contactDeviceId).length > 1;
}
