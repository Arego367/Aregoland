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
 * Wirksamkeit: das Mitglied→Brücke-Relay (`space-cloud-relay.ts`) trägt die
 * beglaubigte Absender-Id des ANFRAGENDEN Mitglieds bis an die Brücke; dort ruft es
 * `evaluateRoomCloudAccess` vor jeder Operation. Ein fehlender/eigener Anfrager
 * (= self, die Brücke überträgt ihre eigene Datei) und ein Brücken-Gerät kommen
 * immer durch; jeder andere muss aktuelles Mitglied des Hauses sein.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces, saveSpaces, type Room, type Space, memberHasDevice, memberRoleList } from "@/app/lib/spaces-domain";
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";
import { SpaceVersionStore } from "@/app/lib/gossip";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import {
  readSpaceRecord,
  readSpaceRecords,
  type SpaceIndexFileRecord,
  type SpaceIndexFileTagRecord,
  type SpaceIndexFileVersionRecord,
  type SpaceIndexFileDeleteRequestRecord,
  type SpaceIndexDownloadRecord,
  type SpaceIndexFolderRecord,
  type SpaceIndexKind,
  type SpaceIndexRecord,
} from "@/app/lib/space-cloud-index-sync";
import { listBridgeDeviceIds } from "@/app/lib/space-cloud-folder-secret-sync";
import {
  CAP_ASSIGN_ROOM_RIGHTS,
  delegationAllowsAt,
  type RoleDelegation,
} from "@/app/lib/space-role-signature";
import {
  getMemberRoomRights,
  type RoomCloudOp,
} from "@/app/lib/space-room-rights-sync";

// ── 1) Raum↔Ordner-Zuordnung ──────────────────────────────────────────────────

/**
 * Einem Raum einen (Top-Level-)Ordner der Haus-Wolke zuweisen oder die Zuordnung
 * lösen (`folderId === null`). Schreibt das `cloudFolderId`-Feld an den Raum und
 * speichert die Spaces — dann Haus-Version hoch und Sync an alle Mitglieder (P2P). Gibt `true` zurück, wenn etwas geändert wurde.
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
  // 2949r: stamped, so the change — an unset too — wins the merge everywhere.
  nextRooms[ri] = { ...nextRooms[ri], cloudFolderId: folderId ?? undefined, cloudFolderSetAt: new Date().toISOString() };
  spaces[si] = { ...spaces[si], rooms: nextRooms };
  if (!saveSpaces(spaces)) return false;
  // 3248b: a plain local save reached nobody — the house sync only carries a
  // change that raised the house version. Raise it and push the house to every
  // member now; whoever is offline pulls it on the next version probe.
  const me = hausIdentity(spaceId)?.deviceId;
  if (me) {
    const space = spaces[si];
    const myRole = space.members.find((m) => memberHasDevice(m, me))?.role ?? "guest";
    SpaceVersionStore.increment(spaceId, me, myRole);
    for (const m of space.members) {
      if (m.deviceId && m.deviceId !== me) void sendSpaceSyncTo(m.deviceId, space);
    }
  }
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
  return resolveRoomForFolderStrict(spaceId, folderId).roomId;
}

/**
 * Dieselbe Auflösung, aber sie sagt zusätzlich, ob die Kette überhaupt AUFGING
 * (1051b). `resolveRoomForFolder` liefert `null` für zwei völlig verschiedene
 * Lagen: „der Ordner gehört zu keinem Raum" und „ich kenne den Ordner (noch)
 * nicht". Beim Lesen ist das egal, beim Schreib-Gate nicht: ein Eintrag in einem
 * hier unbekannten Ordner sähe wie „kein Raum" aus und käme damit ohne Raum-Gate
 * durch — später taucht der Ordner auf und der Eintrag hängt plötzlich in einem
 * Raum, in dem sein Urheber nie schreiben durfte.
 *
 * `known: false` heißt: die Eltern-Kette endet an einem Ordner, den wir nicht
 * haben. `known: true` mit `roomId: null` heißt: die Kette ist bis zur Wurzel
 * gelaufen und kein Ordner darauf gehört zu einem Raum.
 */
export function resolveRoomForFolderStrict(
  spaceId: string,
  folderId: string | null,
): IndexRecordArea {
  if (!folderId) return { known: true, roomId: null };   // Wurzel — kein Raum
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return { known: false, roomId: null };
  // roomId-Lookup pro Ordner-Id (nur Räume mit Zuordnung).
  const roomByFolder = new Map<string, string>();
  for (const r of space.rooms ?? []) {
    if (r.cloudFolderId) roomByFolder.set(r.cloudFolderId, r.id);
  }
  const folders = readSpaceRecords<SpaceIndexFolderRecord>('folder', spaceId);
  const parentOf = new Map<string, string | null>();
  for (const f of folders) parentOf.set(f.id, f.parentFolderId);
  let cur: string | null = folderId;
  const seen = new Set<string>();
  while (cur) {
    if (seen.has(cur)) return { known: false, roomId: null };       // Zyklus → fail-closed
    seen.add(cur);
    const room = roomByFolder.get(cur);
    if (room) return { known: true, roomId: room };
    if (!parentOf.has(cur)) return { known: false, roomId: null };  // Ordner fehlt hier
    cur = parentOf.get(cur) ?? null;
  }
  return { known: true, roomId: null };   // bis zur Wurzel gelaufen, kein Raum darauf
}

// ── Rollen-Raster des raumlosen Bereichs (2949r) ─────────────────────────────
//
// Ein Ordner ohne Raum hat kein Häkchen-Raster; dort gilt das Rollen-Raster der
// Haus-Wolke (Card 10.7): Gründer und Admin alles, Gast nur lesen, jede andere
// Rolle schreibt, ändert aber am Papierkorb und am Löschen nur EIGENE Einträge.
// Bis 2949r stand das nur in der Oberfläche — jeder Empfänger nahm von jedem
// Mitglied alles an.

type RoomlessRole = 'admin' | 'writer' | 'guest';

function roomlessRole(space: Space, deviceId: string): RoomlessRole | null {
  const member = (space.members ?? []).find((m) => memberHasDevice(m, deviceId));
  if (!member) return null;
  const roles = memberRoleList(member);
  if (roles.includes('founder') || roles.includes('admin')) return 'admin';
  if (roles.length > 0 && roles.every((r) => r === 'guest')) return 'guest';
  return 'writer';
}

/** Was `createdBy` made by the same member as `deviceId` (any of their devices)? */
function isOwnEntry(space: Space, deviceId: string, createdBy: unknown): boolean {
  if (typeof createdBy !== 'string' || !createdBy) return false;
  if (createdBy === deviceId) return true;
  const member = (space.members ?? []).find((m) => memberHasDevice(m, deviceId));
  return !!member && memberHasDevice(member, createdBy);
}

function createdByOf(record: unknown): unknown {
  return record && typeof record === 'object' ? (record as { createdByDeviceId?: unknown }).createdByDeviceId : undefined;
}

// ── 2) Brücken-Durchsetzung ───────────────────────────────────────────────────

export interface RoomCloudAccessResult {
  /** Darf die Operation ausgeführt werden? */
  allowed: boolean;
  /** Maschinen-Grund (für Logs/Relay-Antwort, kein UI-Text). */
  reason:
    | 'bridge'          // Anfrager ist ein Brücken-Gerät (Gründer/Verwalter) → verwaltet
    | 'self'            // keine Anfrager-Id → eigene Operation der Brücke
    | 'no-room'         // Ordner gehört zu keinem Raum → alle aktuellen Mitglieder
    | 'granted'         // Mitglied hat das Recht für diese Operation
    | 'not-member'      // Anfrager ist kein aktuelles Mitglied des Hauses
    | 'unknown-folder'  // Ordner-Kette hier nicht auflösbar → fail-closed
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
 *  - Anfrager ist KEIN aktuelles Mitglied des Hauses (Gründer, Mitglied oder
 *    Geschwister-Gerät) → verweigert (`not-member`). Vorher kam jeder mit einer
 *    libsignal-Leitung, der eine Ordner-Id kannte, auf raumlosen Ordnern durch —
 *    auch ein Hinausgeworfener.
 *  - Anfrager ist ein Brücken-Gerät (Gründer + CAP_MANAGE) → erlaubt (`bridge`):
 *    Verwalter dürfen alles, das Rechte-Raster gilt für normale Mitglieder.
 *  - Die Ordner-Kette geht hier nicht auf (Ordner unbekannt, Zyklus) → verweigert
 *    (`unknown-folder`). Ein unbekannter Ordner sah vorher wie „kein Raum" aus
 *    und war damit offen. Ausnahme: der eingerichtete Anhang-Speicher des Hauses
 *    ist per Definition raumlos.
 *  - Ordner gehört zu keinem Raum → erlaubt (`no-room`): für alle aktuellen
 *    Mitglieder; nur raum-gebundene Ordner unterliegen dem Raster.
 *  - Sonst: das vergebene Rechte-Set des Mitglieds für diesen Raum entscheidet;
 *    fehlt es, gilt „keine Rechte" → verweigert (`denied`).
 *
 * Verwendung: das Brücken-Gerät ruft dies VOR `uploadFile`/`downloadFile`/Löschen
 * auf, mit der beglaubigten Absender-Id des Relays als Anfrager.
 */
export function evaluateRoomCloudAccess(
  spaceId: string,
  folderId: string | null,
  op: RoomCloudOp,
  requesterDeviceId?: string | null,
): RoomCloudAccessResult {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const requester = (requesterDeviceId ?? '').trim();
  if (!requester || requester === me) {
    return { allowed: true, reason: 'self', roomId: resolveRoomForFolder(spaceId, folderId) };
  }
  if (!isSpaceMemberDevice(spaceId, requester)) {
    return { allowed: false, reason: 'not-member', roomId: null };
  }
  if (listBridgeDeviceIds(spaceId).includes(requester)) {
    return { allowed: true, reason: 'bridge', roomId: resolveRoomForFolder(spaceId, folderId) };
  }
  const area = resolveRoomForFolderStrict(spaceId, folderId);
  if (!area.known) {
    const attachmentFolder = loadSpaces().find((s) => s.id === spaceId)?.attachmentCloudFolder?.folderId;
    if (!folderId || folderId !== attachmentFolder) {
      return { allowed: false, reason: 'unknown-folder', roomId: null };
    }
    return { allowed: true, reason: 'no-room', roomId: null };
  }
  if (!area.roomId) {
    // 2949r: a guest only reads in the room-less cloud folders. The house's
    // attachment storage is not one of them: every member files attachments.
    const space = loadSpaces().find((s) => s.id === spaceId);
    if (op !== 'see' && space && folderId !== space.attachmentCloudFolder?.folderId
      && roomlessRole(space, requester) === 'guest') {
      return { allowed: false, reason: 'denied', roomId: null };
    }
    return { allowed: true, reason: 'no-room', roomId: null };
  }
  const rights = getMemberRoomRights(spaceId, area.roomId, requester);
  const allowed = !!rights && opGranted(rights, op);
  return { allowed, reason: allowed ? 'granted' : 'denied', roomId: area.roomId };
}

/**
 * Dieselbe Staffel für einen RAUM statt einen Ordner (2949r): ein Eintrag des
 * Download-Bereichs hängt an einem Raum, nicht an einem Ordner. Die Brücke prüft
 * damit, ob ein Mitglied die Bytes eines bestehenden Download-Eintrags
 * überschreiben darf.
 */
export function evaluateRoomAccess(
  spaceId: string,
  roomId: string,
  op: RoomCloudOp,
  requesterDeviceId?: string | null,
): boolean {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const requester = (requesterDeviceId ?? '').trim();
  if (!requester || requester === me) return true;
  if (!isSpaceMemberDevice(spaceId, requester)) return false;
  if (listBridgeDeviceIds(spaceId).includes(requester)) return true;
  const rights = getMemberRoomRights(spaceId, roomId, requester);
  return !!rights && opGranted(rights, op);
}

// ── 3) Wer darf einen Index-Eintrag löschen (944b) ────────────────────────────
//
// Der Wolke-INDEX (Ordner/Dateien/Versionen/Schlagwörter …) gleicht sich P2P
// zwischen den Mitgliedern ab. Eine eingehende Löschung trägt seit 944b einen
// unterschriebenen Nachweis (`space-cloud-index-delete-signature.ts`) — er sagt,
// WER gelöscht hat. Ob dieses Gerät das durfte, entscheidet jeder Empfänger
// selbst, und zwar mit derselben Rechte-Lage, die auch die Brücke durchsetzt:
// Gründer/Bevollmächtigte immer, sonst das raum-gebundene Häkchen „löschen".

/** Wo ein Index-Eintrag liegt. `known:false` = wir kennen den Eintrag (nicht mehr). */
export interface IndexRecordArea {
  known: boolean;
  roomId: string | null;
}

/**
 * Zu welchem Raum gehört ein Index-Eintrag? Aufgelöst über den LOKALEN Index:
 * Version/Schlagwort/Lösch-Antrag hängen an ihrer Datei, die Datei an ihrem
 * Ordner, der Ordner an der Ordner-Eltern-Kette ({@link resolveRoomForFolder}).
 * Kennen wir den Eintrag nicht, kommt `known:false` zurück — dann kann der
 * Aufrufer nur noch dem Nachweis glauben, was dort steht.
 */
export function resolveRoomForIndexRecord(
  spaceId: string,
  kind: SpaceIndexKind,
  recordId: string,
): IndexRecordArea {
  const areaOfFile = (fileId: string | undefined): IndexRecordArea => {
    if (!fileId) return { known: false, roomId: null };
    const file = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
    if (!file || file.spaceId !== spaceId) return { known: false, roomId: null };
    return { known: true, roomId: resolveRoomForFolder(spaceId, file.folderId) };
  };
  switch (kind) {
    case 'folder': {
      const folder = readSpaceRecord<SpaceIndexFolderRecord>('folder', recordId);
      const isRoomFolder = (loadSpaces().find((s) => s.id === spaceId)?.rooms ?? [])
        .some((r) => r.cloudFolderId === recordId);
      if (!folder && !isRoomFolder) return { known: false, roomId: null };
      if (folder && folder.spaceId !== spaceId) return { known: false, roomId: null };
      return { known: true, roomId: resolveRoomForFolder(spaceId, recordId) };
    }
    case 'file': {
      const file = readSpaceRecord<SpaceIndexFileRecord>('file', recordId);
      if (!file || file.spaceId !== spaceId) return { known: false, roomId: null };
      return { known: true, roomId: resolveRoomForFolder(spaceId, file.folderId) };
    }
    case 'fileVersion':
      return areaOfFile(readSpaceRecord<SpaceIndexFileVersionRecord>('fileVersion', recordId)?.fileId);
    case 'fileTag':
      // id = `${fileId}:${tag}` — die Datei steht auch dann noch im Schlüssel,
      // wenn der Schlagwort-Datensatz selbst schon weg ist. Getrennt wird am
      // ERSTEN Doppelpunkt: die Datei-Id ist eine UUID ohne, ein Schlagwort darf
      // welche enthalten.
      return areaOfFile(
        readSpaceRecord<SpaceIndexFileTagRecord>('fileTag', recordId)?.fileId
        ?? (recordId.includes(':') ? recordId.slice(0, recordId.indexOf(':')) : undefined),
      );
    case 'fileDeleteRequest':
      return areaOfFile(readSpaceRecord<SpaceIndexFileDeleteRequestRecord>('fileDeleteRequest', recordId)?.spaceFileId);
    case 'download': {
      // Ein Download-Eintrag nennt seinen Raum SELBST (Card 6.94, Achse 1) —
      // keine Ordner-Kette zu laufen. Ohne Raum gibt es ihn nicht: ein leeres
      // Feld ist kein „raumlos, also frei", sondern ein kaputter Datensatz.
      const entry = readSpaceRecord<SpaceIndexDownloadRecord>('download', recordId);
      if (!entry || entry.spaceId !== spaceId) return { known: false, roomId: null };
      return { known: true, roomId: entry.roomId || null };
    }
    case 'settings':
      // Haus-weite Aufbewahrungs-Einstellung — gehört keinem Raum.
      return { known: true, roomId: null };
  }
}

/**
 * Trägt die Vollmacht dieses Unterzeichners den Eingriff — ZU BEIDEN Zeitpunkten?
 *
 * `at` allein genügt nicht. Der Zeit-Anker (`updatedAt` beim Schreiben,
 * `deleted_at` beim Löschen) steht im vom Absender SELBST unterschriebenen
 * Datensatz: ein Ex-Bevollmächtigter datiert beliebig viele frische Eingriffe in
 * sein früheres Gültigkeitsfenster ZURÜCK und gäbe sich die Erlaubnis damit
 * selbst (**S17**). Darum dieselben zwei Zeitpunkte, die `verifyRoleGrant`,
 * `verifyRoomRightsGrant`, `verifyRoleMatrixGrant` und `verifySpaceDownloadSeal`
 * schon prüfen: die Vollmacht muss zum `at` gegolten haben UND jetzt noch gelten.
 *
 * Der Bestandsschutz, den es dort als `grandfathered` gibt, braucht hier kein
 * Feld: durch dieses Gate läuft NUR Eingehendes (`applyIncomingRecord`,
 * `drainDeferredWrites`, `applyVerifiedDeletion`). Was lokal liegt, wird nie
 * erneut gefragt — es bleibt ohne Zutun liegen (**S15**).
 *
 * Fällt die Vollmacht weg, wird NICHT abgewiesen, sondern durchgefallen: die
 * Mitgliedschaft läuft nicht mit der Vollmacht ab. Der Unterzeichner wird dann
 * wie jedes andere Mitglied behandelt — sein eigener offener Lösch-Antrag (der
 * DSGVO-Weg) und seine Räume mit Häkchen bleiben ihm, nur die Abkürzung um das
 * Raum-Gate herum ist weg. Ein `return false` an dieser Stelle wäre der zu
 * scharfe Riegel: er würfe auch die ehrlichen Nachzügler weg, für die dieser Weg
 * offen bleiben soll.
 *
 * Gemessen am echten Empfangsweg (`applyIncomingSpaceCloudIndex`), 1600: ohne
 * den zweiten Zeitpunkt kommt ein widerrufener, ein abgelaufener und sogar ein
 * aus dem Haus ENTFERNTER Bevollmächtigter durch — haus-weite Aufbewahrung
 * setzen, fremde Dateien in Räumen ohne Recht überschreiben und löschen, fremde
 * Lösch-Anträge entscheiden, und per Lösch-Notiz auf eine noch unbekannte Id
 * sogar den echten Datensatz des GRÜNDERS draußen halten.
 */
function delegationCarriesAt(
  space: { roleDelegations?: RoleDelegation[] },
  signer: string,
  at: number,
  now: number,
): boolean {
  const delegations = space.roleDelegations;
  if (!Array.isArray(delegations)) return false;
  return delegationAllowsAt(delegations, signer, at, CAP_ASSIGN_ROOM_RIGHTS)
    && delegationAllowsAt(delegations, signer, now, CAP_ASSIGN_ROOM_RIGHTS);
}

/**
 * Darf `signerDeviceId` diesen Index-Eintrag löschen? Dieselbe Staffel wie
 * {@link evaluateRoomCloudAccess}, nur ohne den `self`-Fall (hier fragt immer
 * jemand FÜR einen anderen):
 *
 *  - Gründer → ja.
 *  - Bevollmächtigter → ja, solange die Vollmacht zum Zeit-Anker UND jetzt
 *    trägt. Zwei Quellen, weil beide nur lokal-eigenes Wissen
 *    sind: die vom Gründer signierte, haus-weit synchronisierte Vollmacht
 *    (`RoleDelegation` mit `CAP_ASSIGN_ROOM_RIGHTS` — die kennt JEDES Mitglied)
 *    und die Verwalter-Notiz des Gründers (`listBridgeDeviceIds`, nur auf
 *    dessen eigenem Gerät gefüllt).
 *  - Sonst nur ein MITGLIED des Hauses, und dann:
 *    · Haus-weite Einstellungen (`settings`) → nein, das ist Verwaltung.
 *    · Lösch-Antrag (`fileDeleteRequest`) → nein, ebenfalls Verwaltung: er ist
 *      der Nachweis über eine Entscheidung, und ein Antragsteller, der ihn
 *      abräumen darf, braucht das Schreib-Gate gar nicht erst zu überwinden.
 *    · Eintrag gehört zu keinem Raum → ja (wie `no-room` an der Brücke: nur
 *      raum-gebundene Ordner unterliegen dem Raster). AUSNAHME `download`: ein
 *      Download-Eintrag hängt immer an einem Raum (Card 6.94), „kein Raum"
 *      heißt dort nicht „frei", sondern „hier nichts zu prüfen" → nein.
 *    · sonst das Häkchen „löschen" dieses Mitglieds in genau diesem Raum.
 *
 * `at` ist der Lösch-Zeitpunkt aus dem Nachweis. Die Vollmacht wird zu beiden
 * Zeitpunkten geprüft ({@link delegationCarriesAt}): punkt-in-der-Zeit, sonst
 * verlöre eine echte alte Löschung ihre Gültigkeit, sobald die Vollmacht
 * ausläuft — und zusätzlich JETZT, sonst datierte ein Ex-Bevollmächtigter jede
 * neue Löschung in sein altes Fenster zurück.
 *
 * Kennen wir den Eintrag nicht mehr (`known:false`), zählt der im Nachweis
 * behauptete Raum. Mehr ist nicht zu holen: der Eintrag liegt hier nicht, es
 * gibt nichts aufzulösen. Die Lösch-Notiz wirkt dann nur noch vorbeugend gegen
 * einen späteren Schnappschuss — der schlimmste Fall ist, dass ein Mitglied mit
 * Lösch-Recht in Raum R einen ihm unbekannten Eintrag „vorsperrt".
 */
export function mayDeviceDeleteIndexRecord(args: {
  spaceId: string;
  kind: SpaceIndexKind;
  recordId: string;
  /** Der im Nachweis behauptete Raum (nur bei unbekanntem Eintrag maßgeblich). */
  claimedRoomId: string | null;
  signerDeviceId: string;
  /** Lösch-Zeitpunkt (Epoch ms) aus dem Nachweis. */
  at: number;
  /** „Jetzt" für die Vollmacht-Gegenprobe; Default `Date.now()`. */
  now?: number;
}): boolean {
  const signer = (args.signerDeviceId ?? '').trim();
  if (!signer) return false;
  const space = loadSpaces().find((s) => s.id === args.spaceId);
  if (!space) return false;   // Haus unbekannt → nichts anwenden (fail-closed)
  const now = typeof args.now === 'number' ? args.now : Date.now();
  if (space.founderId && signer === space.founderId) return true;
  if (delegationCarriesAt(space, signer, args.at, now)) return true;
  if (listBridgeDeviceIds(args.spaceId).includes(signer)) return true;
  if (!(space.members ?? []).some(m => memberHasDevice(m, signer))) return false;
  if (args.kind === 'settings') return false;
  // Ein Lösch-Antrag ist der NACHWEIS über eine Entscheidung der Verwaltung
  // („bleibt als Audit erhalten", `decideSpaceCloudFileDeleteRequest`).
  // Wegräumen ist darum Verwaltung — sonst liefe das Schreib-Gate nebenan (1534)
  // ins Leere: statt die Entscheidung zu überschreiben, räumte der Antragsteller
  // den ganzen Datensatz ab. Auf zwei Wegen ging das gemessen durch: liegt die
  // Datei im raumlosen Bereich, greift unten kein Raum-Gate; und eine hier
  // unbekannte Id löst gar keinen Raum auf — die eigene Antrag-Id kennt der
  // Antragsteller aber, also genügte sie, um die Entscheidung vorbeugend zu
  // versperren (dieselbe Falle, die `download` unten schon schließt).
  // Es kostet nichts: KEIN Weg in der App löscht einen Antrag — ein Rückzieh-
  // oder Storno-Weg existiert nicht, und `removeSpaceFileFromIndex` räumt beim
  // Annehmen nur Schlagwörter und Versionen ab, den Antrag ausdrücklich nicht.
  if (args.kind === 'fileDeleteRequest') return false;
  const area = resolveRoomForIndexRecord(args.spaceId, args.kind, args.recordId);
  const roomId = area.known ? area.roomId : (args.claimedRoomId || null);
  // Ein Download-Eintrag hängt IMMER an einem Raum (Card 6.94). Kommt hier
  // keiner heraus — der Eintrag liegt nicht (mehr) bei uns und der Nachweis
  // behauptet auch keinen —, gibt es nichts, wogegen zu prüfen wäre. Dann darf
  // ein blosses Mitglied ihn nicht abräumen; sonst genügte eine erfundene Id,
  // um ein künftig eintreffendes Angebot des Hauses vorbeugend zu versperren.
  if (!roomId) {
    if (args.kind === 'download') return false;
    // 2949r: the role matrix of the room-less area. A guest deletes nothing; a
    // writer only own entries (a tag belongs to whoever edits the file's tags).
    // An entry this device does not know cannot be checked for its owner — a
    // writer's delete of it is refused instead of pre-blocking whatever arrives
    // under that id; once the entry is here, the next delivery of the proof
    // (snapshot) passes.
    const role = roomlessRole(space, signer);
    if (role === 'admin') return true;
    if (role !== 'writer' || !area.known) return false;
    if (args.kind === 'fileTag') return true;
    return isOwnEntry(space, signer, createdByOf(readSpaceRecord(args.kind, args.recordId)));
  }
  return getMemberRoomRights(args.spaceId, roomId, signer)?.canDelete === true;
}

// ── 4) Wer darf einen Index-Eintrag SCHREIBEN (1051b) ────────────────────────
//
// Gegenstück zu (3): ein eingehender Datensatz trägt seit 1051b einen
// unterschriebenen Schreib-Nachweis (`space-cloud-index-write-signature.ts`) — er
// sagt, WER ihn gemacht hat. Ob dieses Gerät das durfte, entscheidet jeder
// Empfänger selbst, mit derselben Rechte-Lage wie beim Löschen, nur am Häkchen
// „hochladen".

/** Urteil des Schreib-Gates. `unresolved` = wir können den Bereich (noch) nicht bestimmen. */
export type IndexWriteVerdict = 'allow' | 'deny' | 'unresolved';

/** Der Bereich, in dem ein EINGEHENDER Datensatz landen würde — aus seinem eigenen
 *  (mit-unterschriebenen) Eltern-Zeiger, nicht aus einer Behauptung. */
function areaForIncomingRecord(
  spaceId: string,
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
): IndexRecordArea {
  const areaOfFile = (fileId: string | undefined): IndexRecordArea => {
    if (!fileId) return { known: false, roomId: null };
    const file = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
    if (!file || file.spaceId !== spaceId) return { known: false, roomId: null };
    return resolveRoomForFolderStrict(spaceId, file.folderId);
  };
  switch (kind) {
    case 'folder':
      // Der ELTERN-Ordner bestimmt, wo der neue/umbenannte Ordner hängt.
      return resolveRoomForFolderStrict(spaceId, (record as SpaceIndexFolderRecord).parentFolderId ?? null);
    case 'file':
      return resolveRoomForFolderStrict(spaceId, (record as SpaceIndexFileRecord).folderId ?? null);
    case 'fileVersion':
      return areaOfFile((record as SpaceIndexFileVersionRecord).fileId);
    case 'fileTag':
      return areaOfFile((record as SpaceIndexFileTagRecord).fileId);
    case 'fileDeleteRequest':
      return areaOfFile((record as SpaceIndexFileDeleteRequestRecord).spaceFileId);
    case 'download': {
      // Der Eintrag nennt seinen Raum selbst — und der ist mit-unterschrieben
      // (der Schreib-Nachweis deckt den ganzen Datensatz). Kennen wir den Raum
      // hier noch nicht, steht der Bereich nicht fest: `known:false` legt den
      // Datensatz zurück, statt ihn am Gate vorbeizulassen.
      const roomId = (record as SpaceIndexDownloadRecord).roomId || '';
      if (!roomId) return { known: true, roomId: null };
      const known = (loadSpaces().find((s) => s.id === spaceId)?.rooms ?? [])
        .some((r) => r.id === roomId);
      return known ? { known: true, roomId } : { known: false, roomId: null };
    }
    case 'settings':
      return { known: true, roomId: null };   // haus-weit, gehört keinem Raum
  }
}

/**
 * Die AUFBAU-Regeln eines Download-Eintrags (Card 6.94) — unabhängig davon, WER
 * ihn unterschrieben hat, also auch für den Gründer. Sie halten die drei Achsen
 * auseinander und schließen die eine Kombination aus, die es nicht geben darf:
 * ein gebundener Eintrag auf der öffentlichen Seite.
 *
 * Das Siegel wird hier nur STRUKTURELL geprüft (es lautet auf diesen Eintrag und
 * diesen Inhalt). Seine Krypto prüft, wer es benutzt — beim Anzeigen und beim
 * Ausliefern auf die öffentliche Seite. Grund: dieses Gate ist synchron (es
 * läuft mitten im LWW-Merge), und ein halb geprüftes Siegel wäre schlimmer als
 * ein klar getrenntes.
 */
function downloadRecordIsWellFormed(rec: SpaceIndexDownloadRecord): boolean {
  if (!rec || typeof rec !== 'object') return false;
  if (typeof rec.roomId !== 'string' || !rec.roomId) return false;
  if (rec.access !== 'open' && rec.access !== 'bound') return false;
  if (typeof rec.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(rec.contentHash)) return false;
  if (typeof rec.sizeBytes !== 'number' || !Number.isFinite(rec.sizeBytes) || rec.sizeBytes < 0) return false;
  if (typeof rec.publicListed !== 'boolean') return false;
  // 1215a — gestückelte Ablage: entweder gar nicht angegeben (am Stück, wie der
  // ganze Bestand) oder eine echte Stückgröße. Eine kaputte Zahl hier hieße, der
  // Leser rechnet die Stücke falsch aus und findet nichts.
  if (rec.chunkBytes !== undefined) {
    if (typeof rec.chunkBytes !== 'number' || !Number.isInteger(rec.chunkBytes) || rec.chunkBytes <= 0) return false;
  }
  // Achse 2 ↔ Schlüssel: gebunden heißt verschlüsselt, offen heißt Klartext.
  if (rec.access === 'bound' && (typeof rec.entryKeyId !== 'string' || !rec.entryKeyId)) return false;
  if (rec.access === 'open' && rec.entryKeyId !== null) return false;
  if (rec.publicListed) {
    // Ein gebundener Eintrag kann nie öffentlich sein — draußen gibt es kein
    // Konto, an das er gebunden wäre, und ein Klartext-Versprechen daneben wäre
    // eine Lüge.
    if (rec.access !== 'open') return false;
    // Was unter der Adresse des Hauses liegt, trägt sein Siegel.
    const seal = rec.seal;
    if (!seal || typeof seal !== 'object') return false;
    if (seal.space_id !== rec.spaceId || seal.entry_id !== rec.id) return false;
    if (seal.content_hash !== rec.contentHash || seal.access !== rec.access) return false;
  }
  return true;
}

/**
 * Darf `signerDeviceId` diesen Datensatz schreiben? Dieselbe Staffel wie
 * {@link mayDeviceDeleteIndexRecord}:
 *
 *  - VOR allem anderen bei `download` (Card 6.94): der AUFBAU muss stimmen
 *    ({@link downloadRecordIsWellFormed}) — das gilt auch für den Gründer —, und
 *    der Schalter für die öffentliche Seite (`publicListed`) kommt allein vom
 *    Gründer, auch nicht vom Bevollmächtigten.
 *  - Gründer, Bevollmächtigter (Vollmacht zum Zeit-Anker UND jetzt) und
 *    Brücken-Gerät → ja.
 *  - Sonst nur ein MITGLIED des Hauses, und dann:
 *    · Haus-weite Einstellungen (`settings`) → nein, das ist Verwaltung.
 *    · Lösch-Antrag (`fileDeleteRequest`) → sein EIGENER, noch offener Antrag ja
 *      (das ist der DSGVO-Weg: ein Mitglied ohne Rechte bittet die Verwaltung);
 *      fremde Anträge und die ENTSCHEIDUNG darüber sind Verwaltung. „Noch
 *      offen" wird im ABGELEGTEN Stand nachgesehen, nie im eingehenden — sonst
 *      sagte der Absender selbst, ob er noch schreiben darf (S17, 1534).
 *    · sonst das Häkchen „hochladen" in genau dem Raum, in dem der Eintrag landet
 *      — und, wenn er hier schon liegt, ZUSÄTZLICH in dem, wo er heute liegt.
 *      Sonst schöbe ein Mitglied mit Rechten im raumlosen Bereich einen fremden
 *      Ordner aus einem Raum heraus (ein Verschieben ist ein Schreiben an zwei
 *      Bereichen).
 *
 * `unresolved` (statt `deny`), wenn die Eltern-Kette hier noch nicht aufgeht —
 * bei einer frisch angelegten Datei kann ihr Ordner noch unterwegs sein. Der
 * Aufrufer legt den Datensatz dann zurück und fragt später erneut, statt ihn zu
 * verlieren; angenommen wird er erst, wenn der Bereich feststeht.
 *
 * `at` ist der Zeit-Anker des Datensatzes (`updatedAt`). Die Vollmacht wird zu
 * beiden Zeitpunkten geprüft ({@link delegationCarriesAt}) — punkt-in-der-Zeit
 * UND jetzt; ohne den zweiten schriebe ein Ex-Bevollmächtigter weiter, indem er
 * `updatedAt` in sein altes Fenster zurückdatiert.
 */
export function mayDeviceWriteIndexRecord(args: {
  spaceId: string;
  kind: SpaceIndexKind;
  record: SpaceIndexRecord;
  signerDeviceId: string;
  at: number;
  /** „Jetzt" für die Vollmacht-Gegenprobe; Default `Date.now()`. */
  now?: number;
}): IndexWriteVerdict {
  const signer = (args.signerDeviceId ?? '').trim();
  if (!signer) return 'deny';
  const space = loadSpaces().find((s) => s.id === args.spaceId);
  if (!space) return 'deny';   // Haus unbekannt → nichts anwenden (fail-closed)
  const now = typeof args.now === 'number' ? args.now : Date.now();
  if (args.kind === 'download') {
    // Aufbau VOR der Person: ein Datensatz, der die Achsen vermischt, kommt
    // auch vom Gründer nicht durch.
    if (!downloadRecordIsWellFormed(args.record as SpaceIndexDownloadRecord)) return 'deny';
    // „Gründer entscheidet was auf öffentliche Seite für alle offen und was
    // nicht" (Aras). Also schreibt genau er den Schalter — auch dann, wenn ein
    // anderer den Eintrag eingestellt hat. Ein Mitglied, das einen öffentlichen
    // Eintrag bearbeiten will, ändert damit nichts: seine Fassung fällt weg,
    // und die des Gründers bleibt stehen (fail-closed statt still öffentlich).
    if ((args.record as SpaceIndexDownloadRecord).publicListed
      && (!space.founderId || signer !== space.founderId)) {
      return 'deny';
    }
  }
  if (space.founderId && signer === space.founderId) return 'allow';
  if (delegationCarriesAt(space, signer, args.at, now)) return 'allow';
  if (listBridgeDeviceIds(args.spaceId).includes(signer)) return 'allow';
  if (!(space.members ?? []).some(m => memberHasDevice(m, signer))) return 'deny';
  if (args.kind === 'settings') return 'deny';
  if (args.kind === 'fileDeleteRequest') {
    const req = args.record as SpaceIndexFileDeleteRequestRecord;
    // Der Antragsteller darf nur SEINEN Antrag anfassen, und nur solange er
    // offen ist. Beide Fragen werden getrennt beantwortet, weil sie aus
    // verschiedenen Quellen kommen:
    //
    //  1. Was der EINGEHENDE Datensatz sagt, darf nur VERWEIGERN. `status` und
    //     `requestedByDeviceId` schreibt der Absender selbst und unterschreibt
    //     sie selbst — daraus eine Erlaubnis zu lesen hieße, er gäbe sie sich
    //     selbst (S17). Als Schranke taugen sie: wer `accepted` schickt, will
    //     entscheiden, und das ist Verwaltung.
    //  2. Ob der Antrag noch OFFEN ist, kommt allein aus dem ABGELEGTEN Stand.
    //     Das ist der Punkt, an dem das Gate hier bis 1534 falsch abbog: es
    //     fragte den Absender, ob entschieden sei. Ein Mitglied schickte seinen
    //     Antrag mit neuerem Stempel und `status: 'pending'` erneut, gewann den
    //     LWW-Vergleich — und die Entscheidung des Verwalters samt
    //     `decidedByDeviceId`/`decidedAt`/`decidedReason` war weg, beliebig oft
    //     wiederholbar (gemessen vom Tester, 1505d).
    //
    // Der Weg bleibt trotzdem offen: die Id eines Antrags ist eine frische UUID
    // (`createSpaceCloudFileDeleteRequest`). Nach einer Ablehnung fragt das
    // Mitglied mit einem NEUEN Antrag erneut — der trifft auf `local ===
    // undefined` und kommt durch. Gesperrt ist nur das Zurückdrehen einer schon
    // getroffenen Entscheidung, nicht das erneute Bitten (DSGVO).
    if (req.requestedByDeviceId !== signer) return 'deny';
    if (req.status !== 'pending') return 'deny';
    const local = readSpaceRecord<SpaceIndexFileDeleteRequestRecord>('fileDeleteRequest', req.id);
    if (!local) return 'allow';   // neuer Antrag
    // Erneutes Verteilen des eigenen, noch offenen Antrags (Offline-Nachlauf).
    return local.requestedByDeviceId === signer && local.status === 'pending' ? 'allow' : 'deny';
  }
  // 2949r: kein Raum → das Rollen-Raster (Gast liest nur), nicht mehr „frei".
  const role = roomlessRole(space, signer);
  const mayIn = (area: IndexRecordArea): IndexWriteVerdict => {
    if (!area.known) return 'unresolved';
    if (!area.roomId) return role === 'guest' ? 'deny' : 'allow';
    return getMemberRoomRights(args.spaceId, area.roomId, signer)?.canUpload === true ? 'allow' : 'deny';
  };
  const targetArea = areaForIncomingRecord(args.spaceId, args.kind, args.record);
  const target = mayIn(targetArea);
  if (target !== 'allow') return target;
  const incomingOwner = createdByOf(args.record);
  // Liegt der Eintrag hier schon, ist das Schreiben auch ein Eingriff an seinem
  // JETZIGEN Platz — dort muss der Urheber ebenfalls dürfen. Ein Raum-Ordner
  // zählt auch dann als „liegt hier", wenn wir seinen Ordner-Datensatz noch
  // nicht haben: die Zuordnung Raum→Ordner kommt aus dem Haus-Sync, nicht aus
  // dem Index — sonst schriebe ihn ein Mitglied ohne Recht einfach neu, solange
  // der Datensatz fehlt.
  const isRoomFolder = args.kind === 'folder'
    && (space.rooms ?? []).some((r) => r.cloudFolderId === args.record.id);
  const local = readSpaceRecord(args.kind, args.record.id);
  if (!isRoomFolder && (!local || local.spaceId !== args.spaceId)) {
    // Not here yet: no creator rule. The proof names the LAST writer, not the
    // creator — a file W1 made and W2 renamed reaches a new member or device
    // with W2's proof and W1 as creator; refusing it would hide the file there
    // for good (2949ag). The creator and trash rules below hold for records
    // already here. The creator a NEW record names was settled before this
    // (sync) gate, in the async proof step: W1's creation proof, or credited
    // to the signer (3005c, `settleIncomingCreator` in space-cloud-index-sync).
    return 'allow';
  }
  const currentArea = resolveRoomForIndexRecord(args.spaceId, args.kind, args.record.id);
  const current = mayIn(currentArea);
  if (current !== 'allow' || role !== 'writer' || currentArea.roomId || targetArea.roomId) return current;
  // Room-less on both ends, a writer: the creator stays, and the trash of
  // somebody else's file (in or out) is not his to touch.
  if (local && createdByOf(local) !== incomingOwner) return 'deny';
  if (local && args.kind === 'file'
    && ((local as SpaceIndexFileRecord).deletedAt ?? null) !== ((args.record as SpaceIndexFileRecord).deletedAt ?? null)
    && !isOwnEntry(space, signer, createdByOf(local))) return 'deny';
  return 'allow';
}

/** Fehler, den die Brücke wirft, wenn die Raum-Rechte eine Operation verbieten. */
export class RoomCloudAccessDeniedError extends Error {
  constructor(public readonly op: RoomCloudOp, public readonly roomId: string | null) {
    super(`room_cloud_access_denied:${op}:${roomId ?? ''}`);
    this.name = 'RoomCloudAccessDeniedError';
  }
}
