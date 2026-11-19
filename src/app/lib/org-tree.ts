// Aufgabe 1196b — Organigramm-Tree-Builder mit Sichtbarkeits-Filter.
//
// Liefert für einen bestimmten Anfrager (Viewer) den Teil der Haus-Hierarchie,
// den er im Organigramm-Tab sehen darf. Filter-Eingabe: `Room.orgVisibility`
// pro Knoten plus die Mitgliedschafts-Lage des Viewers (Haus-Mitglied? In der
// Privacy-Maske des Raums? Founder/Admin?).
//
// CEO-Entscheidung zu 1196b: Tree-Build läuft client-seitig, weil Räume
// ausschließlich in `Space.rooms` auf den Clients leben und über
// `space_sync`-Payloads P2P synchronisiert werden — der Signaling-Server
// kennt keinen Raum-State.
//
// 1210: Der `'all'`-Modus ist entfernt — das Organigramm zeigt seinen Tree nur
// Haus-Mitgliedern, nicht echten Außenstehenden. Legacy-Räume mit Altwert
// `'all'` werden in `effectiveOrgVisibility` defensiv auf `'house_members'`
// gemappt (Verhalten ist ohnehin identisch zu vor dem Wegfall).
//
// 4459b (N2): die Regeln laufen im Kern (`core/src/cards/house/sync/rooms.rs`,
// Ops `buildOrgTree`/`effectiveOrgVisibility`); der Kern nennt die Räume als
// Plätze der übergebenen Liste, diese Datei gibt die Objekte des Aufrufers
// zurück.
//
// Subtree-Kaskade: Wenn ein Knoten für den Viewer unsichtbar ist, bleiben
// auch alle Sub-Knoten unsichtbar — die Sichtbarkeit fließt strikt durch die
// Hierarchie nach unten. Das deckt das Schul-Haus-Szenario aus der Card 6.70:
// interner Lehrer-Raum auf `'none'` → seine Untergliederung taucht für
// reguläre Mitglieder nirgendwo auf.

import type { RoomWithPrivacy } from "./room-membership";
import { houseSyncValue, houseText } from "@/app/lib/core/house-core";

export type OrgVisibility = 'house_members' | 'room_members' | 'none';

export const DEFAULT_ORG_VISIBILITY: OrgVisibility = 'house_members';

/**
 * Migrations-Helper: fehlendes Feld auf den Default mappen. 1210: Legacy-Wert
 * `'all'` aus 1196b/c/d/e wird defensiv auf `'house_members'` abgebildet,
 * falls noch Raum-Objekte mit diesem Wert herumliegen.
 */
export function effectiveOrgVisibility(value: OrgVisibility | 'all' | undefined | null): OrgVisibility {
  return houseSyncValue<OrgVisibility>("effectiveOrgVisibility", { value: houseText(value) });
}

export interface OrgRoomLike extends RoomWithPrivacy {
  name: string;
  orgVisibility?: OrgVisibility;
}

export interface OrgTreeNode<T extends OrgRoomLike> {
  room: T;
  depth: number;
  /** Effektive Sichtbarkeit nach Migrations-Default. */
  visibility: OrgVisibility;
  /** Darf der Viewer die Mitglieder-Liste des Knotens sehen? */
  showMembers: boolean;
  children: OrgTreeNode<T>[];
}

export interface BuildOrgTreeOptions {
  /** Aregoland-ID des Anfragers. Leer = anonymer Außenstehender. */
  viewerDeviceId: string;
  /** Mitglieder des Hauses (Quelle: Space.members). Für `house_members`-Check.
   *  187j: `roles` mitführen, damit `canAccessRoom` die Rollen-Sicht
   *  (`visibleRoles`) eines Raums berücksichtigen kann (multi-role). */
  spaceMembers: { deviceId: string; role?: string; roles?: (string)[]; memberDevices?: { devices?: readonly { deviceId?: string }[] } }[];
  /** Founder-ID des Hauses (Quelle: Space.founderId). Sieht alles. */
  founderId: string;
}

/** A node as the core answers it: its room by its place in the list. */
interface CoreOrgNode {
  at: number;
  depth: number;
  visibility: OrgVisibility;
  showMembers: boolean;
  children: CoreOrgNode[];
}

/**
 * Baut den für den Viewer sichtbaren Sub-Tree der Hierarchie (Kern): ein
 * Geschwister-Gerät sieht mit den Augen seines Mitglieds (1221), Founder/Admin
 * sehen alles, sonst `none` → unsichtbar, `house_members` → Haus-Mitglieder,
 * `room_members` → wer den Raum betreten darf (`canAccessRoom`). Ein
 * unsichtbarer Knoten nimmt seinen ganzen Subtree mit (Kaskade);
 * `showMembers` nur für Founder/Admin oder wer den Raum betreten darf.
 */
export function buildOrgTree<T extends OrgRoomLike>(
  rooms: T[],
  options: BuildOrgTreeOptions,
): OrgTreeNode<T>[] {
  const nodes = houseSyncValue<CoreOrgNode[]>("buildOrgTree", {
    rooms: houseText(rooms),
    viewerDeviceId: houseText(options.viewerDeviceId),
    spaceMembers: houseText(options.spaceMembers),
    founderId: houseText(options.founderId),
  });
  const lift = (n: CoreOrgNode): OrgTreeNode<T> => ({
    room: rooms[n.at],
    depth: n.depth,
    visibility: n.visibility,
    showMembers: n.showMembers,
    children: n.children.map(lift),
  });
  return nodes.map(lift);
}
