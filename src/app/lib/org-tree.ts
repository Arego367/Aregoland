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
// Subtree-Kaskade: Wenn ein Knoten für den Viewer unsichtbar ist, bleiben
// auch alle Sub-Knoten unsichtbar — die Sichtbarkeit fließt strikt durch die
// Hierarchie nach unten. Das deckt das Schul-Haus-Szenario aus der Card 6.70:
// interner Lehrer-Raum auf `'none'` → seine Untergliederung taucht für
// reguläre Mitglieder nirgendwo auf.

import { canAccessRoom, type RoomWithPrivacy } from "./room-membership";
import { getRoomChildren } from "./room-tree";

export type OrgVisibility = 'house_members' | 'room_members' | 'none';

export const DEFAULT_ORG_VISIBILITY: OrgVisibility = 'house_members';

/**
 * Migrations-Helper: fehlendes Feld auf den Default mappen. 1210: Legacy-Wert
 * `'all'` aus 1196b/c/d/e wird defensiv auf `'house_members'` abgebildet,
 * falls noch Raum-Objekte mit diesem Wert herumliegen.
 */
export function effectiveOrgVisibility(value: OrgVisibility | 'all' | undefined | null): OrgVisibility {
  if (value === 'all') return 'house_members';
  return value ?? DEFAULT_ORG_VISIBILITY;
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

/**
 * 1221: Zu welcher MITGLIEDS-ID gehört das betrachtende Gerät? Für ein normales
 * Mitglied ist das seine eigene ID; für ein Geschwister-Gerät die des Mitglieds,
 * das es mitträgt (geprüfte Geräte-Liste, `space-member-devices.ts`). Wer gar
 * kein Mitglied ist, behält seine ID und bleibt Gast.
 */
function resolveViewerMemberId(
  viewerDeviceId: string,
  spaceMembers: BuildOrgTreeOptions['spaceMembers'],
): string {
  if (!viewerDeviceId) return viewerDeviceId;
  if (spaceMembers.some(m => m.deviceId === viewerDeviceId)) return viewerDeviceId;
  return spaceMembers.find(m => m.memberDevices?.devices?.some(d => d?.deviceId === viewerDeviceId))?.deviceId ?? viewerDeviceId;
}

/**
 * Baut den für den Viewer sichtbaren Sub-Tree der Hierarchie. Wurzel-Räume
 * (parentRoomId = null/undef) sind die Top-Level-Knoten unterm Haus selbst.
 *
 * Vorgehen: rekursiver DFS ab den Wurzel-Räumen. Pro Knoten wird die
 * Sichtbarkeit gegen den Viewer geprüft (`isNodeVisibleForViewer`). Wenn
 * unsichtbar → Knoten + gesamter Subtree fallen weg (Kaskade). Sichtbar →
 * Knoten landet im Ergebnis, Kinder werden rekursiv eingebettet.
 *
 * Pro Knoten wird zusätzlich `showMembers` bestimmt: Mitglieder-Liste und
 * Rollen sieht nur, wer auch in den Raum hineinsehen darf (`canAccessRoom`)
 * oder Founder/Admin ist. Reine „ich sehe den Knoten" ist Strukturwissen,
 * Privacy-Maske bleibt vor Außenstehenden geschützt.
 */
export function buildOrgTree<T extends OrgRoomLike>(
  rooms: T[],
  options: BuildOrgTreeOptions,
): OrgTreeNode<T>[] {
  const { spaceMembers, founderId } = options;
  // 1221: Ein Geschwister-Gerät sieht das Haus mit den Augen SEINES Mitglieds —
  // sonst wäre mein Zweitgerät im eigenen Organigramm ein Fremder. Ab hier zählt
  // die Mitglieds-ID; ein Nicht-Mitglied behält seine eigene (Gast-Sicht).
  const viewerDeviceId = resolveViewerMemberId(options.viewerDeviceId, spaceMembers);
  const viewerRole = viewerDeviceId
    ? spaceMembers.find(m => m.deviceId === viewerDeviceId)?.role
    : undefined;
  const isFounderOrAdmin =
    viewerDeviceId === founderId || viewerRole === 'admin';
  const isHouseMember = Boolean(
    viewerDeviceId && spaceMembers.some(m => m.deviceId === viewerDeviceId),
  );

  const visited = new Set<string>();
  const recurse = (parentId: string | null, depth: number): OrgTreeNode<T>[] => {
    const out: OrgTreeNode<T>[] = [];
    for (const room of getRoomChildren(rooms, parentId)) {
      if (visited.has(room.id)) continue;
      visited.add(room.id);
      const visibility = effectiveOrgVisibility(room.orgVisibility);
      const visible = isNodeVisibleForViewer({
        rooms,
        room,
        visibility,
        viewerDeviceId,
        isHouseMember,
        isFounderOrAdmin,
        spaceMembers,
      });
      if (!visible) continue; // Subtree-Kaskade: Kinder erst gar nicht laufen.
      const showMembers =
        isFounderOrAdmin || canAccessRoom(rooms, room, viewerDeviceId, spaceMembers);
      out.push({
        room,
        depth,
        visibility,
        showMembers,
        children: recurse(room.id, depth + 1),
      });
    }
    return out;
  };
  return recurse(null, 0);
}

interface VisibilityCheckInput<T extends OrgRoomLike> {
  rooms: T[];
  room: T;
  visibility: OrgVisibility;
  viewerDeviceId: string;
  isHouseMember: boolean;
  isFounderOrAdmin: boolean;
  spaceMembers: { deviceId: string; role?: string; roles?: (string)[]; memberDevices?: { devices?: readonly { deviceId?: string }[] } }[];
}

function isNodeVisibleForViewer<T extends OrgRoomLike>(input: VisibilityCheckInput<T>): boolean {
  const { rooms, room, visibility, viewerDeviceId, isHouseMember, isFounderOrAdmin, spaceMembers } = input;
  if (isFounderOrAdmin) return true;
  if (visibility === 'none') return false;
  if (visibility === 'house_members') return isHouseMember;
  // 'room_members' — Privacy-Maske entlang aller Eltern, mit Creator/Moderator-Bypass.
  // 187j: spaceMembers durchreichen → auch Rollen-Sicht (visibleRoles) zählt.
  return canAccessRoom(rooms, room, viewerDeviceId, spaceMembers);
}
