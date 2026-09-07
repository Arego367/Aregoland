/**
 * Abschied vom Haus — „ich bin weg, tschüss".
 *
 * Wer sein Konto löscht, verabschiedet sich vorher bei allem, woran er hängt
 * (Aras, Deckblatt 903). Für Kontakte lief das schon; hier ist die Haus-Seite.
 * Angemeldet wird der Kanal an der EINEN Stelle: `account-farewell.ts`.
 *
 * **Der Abschied ist der vorhandene Entfernungs-Tombstone** (`removedMembers`,
 * Card 6.23), kein neuer Nachrichtentyp: das Gerät schickt jedem Mitglied einen
 * ganz normalen Haus-Sync, in dem es selbst nicht mehr im Roster steht und ein
 * Tombstone auf die eigene Geräte-ID sitzt. Das hat drei Vorteile gegenüber
 * einer eigenen „ich gehe"-Nachricht:
 *
 * - Der Tombstone **reist im Roster-Merge weiter**. Wer im Moment des
 *   Abschieds offline war, erfährt es später von einem anderen Mitglied —
 *   ohne dass irgendetwas auf dem Server liegen bleibt.
 * - Ein alter Peer-Stand kann den Weggegangenen **nicht wiederbeleben** (genau
 *   dafür gibt es den Tombstone).
 * - Kein Empfangs-Code nötig: jedes bestehende Gerät versteht ihn schon.
 *
 * **Häuser, in denen ich Gründer bin, werden ausgelassen.** Ein Tombstone auf
 * den Gründer wird beim Empfänger verworfen — ein Haus verliert seinen Gründer
 * nie per Tombstone (`mergeSpaceRoster`), sonst könnte ein Mit-Mitglied ein
 * ganzes Haus enthaupten. Wer sein Haus abgeben will, stellt dafür einen Antrag
 * bei uns; ein Mensch gibt ihn frei (1617). Hier etwas zu senden wäre wirkungslos
 * — und ein Weg, der es doch könnte, bräuchte eine Unterschrift, sonst behauptet
 * jeder „der Gründer ist weg".
 *
 * 1617: Hier stand die Erbfolge als Antwort auf diesen Fall — server-getrieben
 * nach einem Hard-Delete oder nach Ablauf einer Inaktivitäts-Frist. Beides ist
 * ersatzlos ausgebaut (Aras: „Keine Automatisierung, keine Erbfolge, nichts der
 * gleichen").
 *
 * **Best-Effort, mit Absicht.** Erreicht wird nur, wer gerade erreichbar ist;
 * beim automatischen Aufräumen nach 180/365 Tagen läuft gar kein Gerät mehr,
 * das tschüss sagen könnte. Das ist gewollt und kein Fehler — es gibt dafür
 * keinen Server-Puffer (eiserne Regel). Die Lücke fängt das Lebenszeichen ab:
 * wer sich nicht verabschieden konnte, fällt dem Gründer irgendwann als „seit
 * Monaten nicht mehr hier" auf (Card 6.81/6.82).
 */

import { SpaceVersionStore } from '@/app/lib/gossip';
import { sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import {
  addRemovedMember,
  loadSpaces,
  type Space, memberHasDevice } from '@/app/lib/spaces-domain';

/** Ein Haus, von dem sich dieses Gerät verabschieden kann. */
export interface SpaceFarewellPlan {
  spaceId: string;
  /** Der Haus-Stand OHNE mich, mit Tombstone auf meine Geräte-ID. */
  space: Space;
  /** An wen der Abschied geht (alle übrigen Mitglieder, ohne mich). */
  recipients: string[];
}

/**
 * Rechnet aus, von welchen Häusern sich dieses Gerät verabschiedet und wie der
 * Stand aussieht, den die anderen bekommen. Reine Rechnung — kein Senden.
 *
 * Ausgelassen werden: das offizielle Haus (kein echter Roster), Häuser ohne
 * eigene Mitgliedschaft, Häuser ohne weitere Mitglieder (niemand da, dem man
 * tschüss sagen könnte) und Häuser, in denen ich Gründer bin (Begründung am
 * Modul-Kopf).
 */
export function planSpaceFarewell(spaces: readonly Space[], myDeviceId: string, nowMs = Date.now()): SpaceFarewellPlan[] {
  if (!myDeviceId) return [];
  const stamp = new Date(nowMs).toISOString();
  const plans: SpaceFarewellPlan[] = [];
  for (const space of spaces) {
    if (!space?.id) continue;
    const members = space.members ?? [];
    // 1221: Auch wenn ich mit einem GESCHWISTER-Gerät ausräume, gilt der
    // Abschied dem Mitglied — mit dem Konto gehen alle seine Geräte, und der
    // Tombstone muss auf die Mitglieds-ID lauten, sonst verwirft ihn jeder
    // Empfänger als unbekannt.
    const me = members.find(m => m && memberHasDevice(m, myDeviceId));
    if (!me) continue;
    const memberId = me.deviceId;
    // Gründer: der Tombstone würde beim Empfänger ohnehin verworfen.
    if (space.founderId === memberId || me.role === 'founder') continue;
    const recipients = members
      .map(m => m?.deviceId)
      .filter((id): id is string => !!id && id !== memberId && id !== 'aregoland');
    if (recipients.length === 0) continue;
    plans.push({
      spaceId: space.id,
      space: {
        ...space,
        members: members.filter(m => m?.deviceId !== memberId),
        removedMembers: addRemovedMember(space.removedMembers, memberId, stamp),
      },
      recipients,
    });
  }
  return plans;
}

/**
 * Verabschiedet sich bei allen Häusern. Wird von `sayFarewell`
 * (`account-farewell.ts`) gerufen, nicht direkt.
 *
 * Die Space-Version wird HOCHGEZÄHLT, bevor der Stand gebaut wird: ein Austritt
 * ist eine echte Roster-Änderung, und mit frischer Version läuft sie beim
 * Empfänger über den normalen Annahme-Pfad statt nur über den
 * Versions-Gate-Bypass.
 */
export async function saySpaceFarewell(myDeviceId: string): Promise<void> {
  const plans = planSpaceFarewell(loadSpaces(), myDeviceId);
  const sends: Promise<unknown>[] = [];
  for (const plan of plans) {
    const myRole = (loadSpaces().find(s => s.id === plan.spaceId)?.members ?? [])
      .find(m => memberHasDevice(m, myDeviceId))?.role ?? 'guest';
    SpaceVersionStore.increment(plan.spaceId, myDeviceId, myRole);
    for (const recipient of plan.recipients) {
      sends.push(sendSpaceSyncTo(recipient, plan.space));
    }
  }
  await Promise.all(sends);
}
