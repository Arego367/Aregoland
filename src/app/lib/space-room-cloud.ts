/**
 * Raum-Wolke-Zuordnung + Brücken-Durchsetzung (Aufgabe 524bx).
 *
 * Zwei Dinge wohnen hier, weil sie zusammengehören:
 *
 *  1) Raum↔Ordner-Zuordnung — jeder Raum kann eine eigene Wolke/einen Ordner haben
 *     („dort ist dein Platz", Aras 524bs). Die Zuordnung liegt als `cloudFolderId`
 *     direkt am `Room` (Datenmodell in `spaces-domain.ts`) und reist mit dem
 *     bestehenden Raum-Sync (Haus-Sync, P2P) — KEIN Server (EISERNE REGEL 521/2).
 *     Hier: Setzen/Lesen der Zuordnung + der Umkehr-Resolver Ordner→Raum (Dateien
 *     in Unter-Ordnern erben den Raum über die Ordner-Eltern-Kette).
 *
 *  2) Brücken-Durchsetzung — das schlüssel-haltende Brücken-Gerät (Weg B: Gründer +
 *     CAP_MANAGE-Verwalter) prüft die Raum-Rechte des Anfragenden, BEVOR es eine
 *     Datei-Operation (sehen/hochladen/löschen) für ihn ausführt. Da nur die Brücke
 *     das Speicher-Geheimnis hält, kann kein Mitglied die Rechte umgehen — genau
 *     deshalb hängt das Rechte-Modell an Weg B (CEO 524bt/524bk).
 *
 * WICHTIG zur Wirksamkeit (ehrlich dokumentiert, kein Versprechen in der App —
 * Aras 524bq): Die Durchsetzung wird erst material, sobald das Mitglied→Brücke-Relay
 * (524ca, noch nicht gebaut) die Identität des ANFRAGENDEN Mitglieds bis an die
 * Brücke trägt. HEUTE überträgt die Brücke nur ihre EIGENEN Dateien (524bv,
 * Brücke-direkt); ein Nicht-Brücken-Gerät hat kein Geheimnis und fällt auf den
 * Server-Proxy zurück. `evaluateRoomCloudAccess` lässt darum ein Brücken-Gerät
 * (und einen fehlenden/eigenen Anfrager = self) immer durch — der Wächter ist schon
 * an der Operation verdrahtet (`uploadBlobToSpaceChain` / `fetchSpaceCloudBlobDirect`
 * in `space-cloud-api.ts`), 524ca reicht nur noch die echte Anfrager-Id hinein.
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadSpaces, saveSpaces, type Room } from "@/app/lib/spaces-domain";
import { readSpaceRecords, type SpaceIndexFolderRecord } from "@/app/lib/space-cloud-index-sync";
import { listBridgeDeviceIds } from "@/app/lib/space-cloud-folder-secret-sync";
import {
  getMemberRoomRights,
  type RoomCloudOp,
} from "@/app/lib/space-room-rights-sync";

// ── 1) Raum↔Ordner-Zuordnung ──────────────────────────────────────────────────

/** Die Ordner-Id, die einem Raum zugewiesen ist, oder `null`. */
export function getRoomCloudFolderId(spaceId: string, roomId: string): string | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const room = space?.rooms?.find((r) => r.id === roomId);
  return room?.cloudFolderId ?? null;
}

/**
 * Einem Raum einen (Top-Level-)Ordner der Haus-Wolke zuweisen oder die Zuordnung
 * lösen (`folderId === null`). Schreibt das `cloudFolderId`-Feld an den Raum und
 * speichert die Spaces — die Zuordnung propagiert über den bestehenden Raum-Sync
 * (Haus-Heartbeat, P2P). Gibt `true` zurück, wenn etwas geändert wurde.
 */
export function setRoomCloudFolder(
  spaceId: string,
  roomId: string,
  folderId: string | null,
): boolean {
  const spaces = loadSpaces();
  const si = spaces.findIndex((s) => s.id === spaceId);
  if (si < 0) return false;
  const rooms = spaces[si].rooms ?? [];
  const ri = rooms.findIndex((r) => r.id === roomId);
  if (ri < 0) return false;
  const current = rooms[ri].cloudFolderId ?? null;
  if (current === (folderId ?? null)) return false;
  const nextRooms = rooms.slice();
  nextRooms[ri] = { ...nextRooms[ri], cloudFolderId: folderId ?? undefined };
  spaces[si] = { ...spaces[si], rooms: nextRooms };
  saveSpaces(spaces);
  return true;
}

/**
 * Umkehr-Resolver: Zu welchem Raum gehört ein Ordner? Eine Datei liegt in einem
 * (ggf. tief verschachtelten) Ordner; der zugehörige Raum ist der erste Ordner auf
 * der Eltern-Kette, der einem Raum als `cloudFolderId` zugewiesen ist. Liefert die
 * `roomId` oder `null` (Ordner gehört zu keinem Raum → kein Raum-Rechte-Gate, die
 * Datei folgt dem bestehenden Ordner-Schlüssel-/Delegations-Zugriff).
 *
 * Die Ordner-Eltern-Kette stammt aus dem lokalen Wolke-Index (`space-cloud-index-sync`,
 * `parentFolderId`). Ein Zyklus-Schutz (besuchte Ids) verhindert Endlosschleifen bei
 * defektem Index.
 */
export function resolveRoomForFolder(spaceId: string, folderId: string | null): string | null {
  if (!folderId) return null;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return null;
  // roomId-Lookup pro Ordner-Id (nur Räume mit Zuordnung).
  const roomByFolder = new Map<string, string>();
  for (const r of space.rooms ?? []) {
    if (r.cloudFolderId) roomByFolder.set(r.cloudFolderId, r.id);
  }
  if (roomByFolder.size === 0) return null;
  const folders = readSpaceRecords<SpaceIndexFolderRecord>('folder', spaceId);
  const parentOf = new Map<string, string | null>();
  for (const f of folders) parentOf.set(f.id, f.parentFolderId);
  let cur: string | null = folderId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const room = roomByFolder.get(cur);
    if (room) return room;
    cur = parentOf.get(cur) ?? null;
  }
  return null;
}

// ── 2) Brücken-Durchsetzung ───────────────────────────────────────────────────

export interface RoomCloudAccessResult {
  /** Darf die Operation ausgeführt werden? */
  allowed: boolean;
  /** Maschinen-Grund (für Logs/Relay-Antwort, kein UI-Text). */
  reason:
    | 'bridge'          // Anfrager ist ein Brücken-Gerät (Gründer/Verwalter) → verwaltet
    | 'self'            // keine Anfrager-Id → eigene Operation der Brücke
    | 'no-room'         // Ordner gehört zu keinem Raum → kein Raum-Gate
    | 'granted'         // Mitglied hat das Recht für diese Operation
    | 'denied';         // Mitglied hat das Recht nicht (bzw. kein Record)
  /** Der aufgelöste Raum, falls der Ordner einem zugewiesen ist. */
  roomId: string | null;
}

function opGranted(rights: { canSee: boolean; canUpload: boolean; canDelete: boolean }, op: RoomCloudOp): boolean {
  switch (op) {
    case 'see': return rights.canSee;
    case 'upload': return rights.canUpload;
    case 'delete': return rights.canDelete;
  }
}

/**
 * Kern der Durchsetzung. Entscheidet, ob `requesterDeviceId` die Operation `op` auf
 * `folderId` (in `spaceId`) ausführen darf:
 *
 *  - Kein/eigener Anfrager (`requesterDeviceId` leer oder = eigenes Gerät) → erlaubt
 *    (`self`): die Brücke überträgt ihre eigene Datei (heutiger 524bv-Fall).
 *  - Anfrager ist ein Brücken-Gerät (Gründer + CAP_MANAGE) → erlaubt (`bridge`):
 *    Verwalter dürfen alles, das Rechte-Raster gilt für normale Mitglieder.
 *  - Ordner gehört zu keinem Raum → erlaubt (`no-room`): nur raum-gebundene Ordner
 *    unterliegen dem Raster; sonstige Haus-Wolke-Dateien folgen dem bestehenden
 *    Ordner-Schlüssel-/Delegations-Zugriff (keine Verhaltens-Regression).
 *  - Sonst: das vergebene Rechte-Set des Mitglieds für diesen Raum entscheidet;
 *    fehlt es, gilt „keine Rechte" → verweigert (`denied`).
 *
 * Verwendung: das Brücken-Gerät ruft dies VOR `uploadFile`/`downloadFile`/Löschen
 * auf. Materiell wirksam wird es mit dem Mitglied→Brücke-Relay (524ca), das die
 * echte Anfrager-Id liefert.
 */
export function evaluateRoomCloudAccess(
  spaceId: string,
  folderId: string | null,
  op: RoomCloudOp,
  requesterDeviceId?: string | null,
): RoomCloudAccessResult {
  const me = loadIdentity()?.deviceId ?? '';
  const requester = (requesterDeviceId ?? '').trim();
  if (!requester || requester === me) {
    return { allowed: true, reason: 'self', roomId: resolveRoomForFolder(spaceId, folderId) };
  }
  if (listBridgeDeviceIds(spaceId).includes(requester)) {
    return { allowed: true, reason: 'bridge', roomId: resolveRoomForFolder(spaceId, folderId) };
  }
  const roomId = resolveRoomForFolder(spaceId, folderId);
  if (!roomId) {
    return { allowed: true, reason: 'no-room', roomId: null };
  }
  const rights = getMemberRoomRights(spaceId, roomId, requester);
  const allowed = !!rights && opGranted(rights, op);
  return { allowed, reason: allowed ? 'granted' : 'denied', roomId };
}

/** Bequemer Boolean-Wrapper für die Aufrufstelle. */
export function mayMemberOperateOnFolder(
  spaceId: string,
  folderId: string | null,
  op: RoomCloudOp,
  requesterDeviceId?: string | null,
): boolean {
  return evaluateRoomCloudAccess(spaceId, folderId, op, requesterDeviceId).allowed;
}

/** Fehler, den die Brücke wirft, wenn die Raum-Rechte eine Operation verbieten. */
export class RoomCloudAccessDeniedError extends Error {
  constructor(public readonly op: RoomCloudOp, public readonly roomId: string | null) {
    super(`room_cloud_access_denied:${op}:${roomId ?? ''}`);
    this.name = 'RoomCloudAccessDeniedError';
  }
}
