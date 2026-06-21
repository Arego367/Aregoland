/**
 * Raum-Wolke-Rechte-Sync (Aufgabe 524bx) — die raum-gebundenen Datei-Rechte eines
 * Hauses (pro Raum, pro Mitglied: sehen / hochladen / löschen) leben lokal auf den
 * Geräten der Mitglieder und gleichen sich P2P über die bestehende HAUS-Sync
 * (`sendSpaceSync` / der opake `space_sync_enc`-Envelope, libsignal 1:1) zwischen
 * den Mitgliedern ab — derselbe Kanal wie der Wolke-Index (`space-cloud-index-sync`),
 * die Ordner-Schlüssel und die Delegations-Nachweise.
 *
 * Modell (Aras 524bo/524bs, CEO 524bt): Jeder Raum hat seine eigene Wolke/seinen
 * Ordner („dort ist dein Platz"). Der Gründer/Verwalter vergibt jedem Mitglied pro
 * Raum drei Häkchen — sehen (`canSee`), hochladen (`canUpload`), löschen
 * (`canDelete`). KEINE feineren Stufen (Aras 524bs „das wars eigentlich").
 *
 * EISERNE REGEL (521, Verstoß 2): Die Rechte-Konfiguration ist Haus-Wissen → sie
 * liegt P2P im Haus (wie Mitglieder/Räume/Termine, die schon P2P laufen), NICHT auf
 * dem Server. Der Server sieht nur `space_id` (Routing) + Ciphertext, nie wer welche
 * Rechte hat. Durchgesetzt werden die Rechte am Brücken-Gerät (Weg B): nur die
 * speicher-besitzenden Geräte (Gründer + CAP_MANAGE-Verwalter) halten das
 * Speicher-Geheimnis und prüfen die Rechte des Anfragenden, BEVOR sie eine Operation
 * für ihn ausführen — siehe `space-room-cloud.ts` (`evaluateRoomCloudAccess`).
 *
 * Topf (localStorage, alle Häuser gemischt, gefiltert über das `spaceId`-Feld):
 *  - `aregoland_space_room_rights` — RoomCloudRightRecord[]  (id = `${roomId}:${memberDeviceId}`)
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt`; Lösch-Notizen (Tombstones,
 * Aufgabe 370) verhindern die Wiederbelebung eines entzogenen Rechts über einen
 * Schnappschuss. Record-Ids sind hausübergreifend eindeutig (`${roomId}:${deviceId}`,
 * Raum-Ids sind global eindeutig) — der Tombstone-Topf ist daher global.
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  mergeTombstones,
  type TombstoneBundle,
} from "@/app/lib/device-sync-tombstones";

// ── Record-Typ ────────────────────────────────────────────────────────────────

/** Die drei Häkchen, die ein Mitglied in einem Raum haben kann. */
export interface RoomCloudRights {
  canSee: boolean;
  canUpload: boolean;
  canDelete: boolean;
}

/** Eine Operation, die an der Brücke gegen die Rechte geprüft wird. */
export type RoomCloudOp = 'see' | 'upload' | 'delete';

/**
 * Das Rechte-Set eines Mitglieds in einem Raum. `spaceId` trägt die
 * Haus-Zugehörigkeit (Snapshot-Filter), `id = ${roomId}:${memberDeviceId}` ist
 * hausübergreifend eindeutig, `updatedAt` (ISO) ist der echte Änderungs-Zeitpunkt
 * für LWW.
 */
export interface RoomCloudRightRecord extends RoomCloudRights {
  spaceId: string;
  id: string;
  updatedAt: string;
  roomId: string;
  memberDeviceId: string;
}

const STORE = {
  key: 'aregoland_space_room_rights',
  pot: 'space_room_rights',     // Lösch-Notiz-Topf (Aufgabe 370)
  notify: 'aregoland-space-room-rights-changed',
};

/** Stabile Record-Id aus Raum + Mitglieds-Gerät. */
export function roomRightId(roomId: string, memberDeviceId: string): string {
  return `${roomId}:${memberDeviceId}`;
}

// ── Transport-Nutzlast (reist über den Haus-Sync-Envelope) ───────────────────
//
// `kind: 'space-room-rights'` diskriminiert sie vom Voll-Sync und den anderen
// Domänen (`cloud-folder-key`, `cloud-delegation`, `space-cloud-index`,
// `space-folder-provider-secret`). `space_id` ist die Klartext-Routing-Hilfe.

interface RoomRightsOpMessage {
  kind: 'space-room-rights';
  op: 'add' | 'update' | 'remove';
  space_id: string;
  /** Bei add/update gesetzt; bei remove leer. */
  record?: RoomCloudRightRecord;
  /** Bei remove gesetzt. */
  record_id?: string;
  ts: string;
}

interface RoomRightsRequestMessage {
  kind: 'space-room-rights';
  op: 'request';
  space_id: string;
  /** Wer den Schnappschuss anfragt — dorthin geht die Antwort. */
  requester_id: string;
  ts: string;
}

interface RoomRightsSnapshotMessage {
  kind: 'space-room-rights';
  op: 'snapshot';
  space_id: string;
  records: RoomCloudRightRecord[];
  tombstones: TombstoneBundle;
  ts: string;
}

export type RoomRightsMessage =
  | RoomRightsOpMessage
  | RoomRightsRequestMessage
  | RoomRightsSnapshotMessage;

/** True, wenn ein entschlüsselter Sync-Payload eine Raum-Rechte-Nachricht ist. */
export function isRoomRightsMessage(payload: unknown): payload is RoomRightsMessage {
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-room-rights';
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead(): RoomCloudRightRecord[] {
  try {
    const raw = localStorage.getItem(STORE.key);
    return raw ? (JSON.parse(raw) as RoomCloudRightRecord[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(list: RoomCloudRightRecord[]): void {
  localStorage.setItem(STORE.key, JSON.stringify(list));
}

function dispatch(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STORE.notify));
  }
}

// ── Lese-Helfer ───────────────────────────────────────────────────────────────

/** Alle Rechte-Records eines Hauses aus der lokalen Ablage. */
export function readRoomRights(spaceId: string): RoomCloudRightRecord[] {
  return safeRead().filter((r) => r.spaceId === spaceId);
}

/** Alle Rechte-Records eines bestimmten Raums. */
export function readRoomRightsForRoom(spaceId: string, roomId: string): RoomCloudRightRecord[] {
  return safeRead().filter((r) => r.spaceId === spaceId && r.roomId === roomId);
}

/**
 * Das Rechte-Set eines Mitglieds in einem Raum, oder `null`, wenn der Gründer dem
 * Mitglied für diesen Raum (noch) nichts vergeben hat. „Kein Record" heißt „keine
 * Rechte" — die Durchsetzung (`evaluateRoomCloudAccess`) wertet das als Verweigerung
 * (außer für Brücken-Geräte, die ohnehin verwalten).
 */
export function getMemberRoomRights(
  spaceId: string,
  roomId: string,
  memberDeviceId: string,
): RoomCloudRightRecord | null {
  const id = roomRightId(roomId, memberDeviceId);
  return safeRead().find((r) => r.id === id && r.spaceId === spaceId) ?? null;
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

function internalSaveRecord(record: RoomCloudRightRecord): boolean {
  if (isResurrection(STORE.pot, record.id, ts(record.updatedAt))) return false;
  const all = safeRead();
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(STORE.pot, record.id);
  safeWrite(all);
  dispatch();
  return true;
}

function internalRemoveRecord(id: string, deletedAtMs = Date.now()): boolean {
  markTombstone(STORE.pot, id, deletedAtMs);
  const all = safeRead();
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(filtered);
  dispatch();
  return true;
}

// ── Empfänger-Auflösung + Broadcast über die Haus-Sync ────────────────────────

/** Die Mitglieder-DeviceIds eines Hauses (ohne self), Gründer inklusive. */
function spaceRecipients(spaceId: string): string[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const me = loadIdentity()?.deviceId ?? '';
  const ids = new Set<string>();
  for (const m of space.members) if (m.deviceId) ids.add(m.deviceId);
  if (space.founderId) ids.add(space.founderId);
  ids.delete(me);
  ids.delete('aregoland');
  return Array.from(ids);
}

function broadcastToSpace(spaceId: string, message: RoomRightsMessage): void {
  for (const recipient of spaceRecipients(spaceId)) {
    sendSpaceSync(recipient, message).catch(() => {});
  }
}

// ── Schreib-Helfer (für die UI in 524by) ──────────────────────────────────────

/**
 * Gründer/Verwalter-Action: einem Mitglied in einem Raum ein Rechte-Set vergeben
 * (oder ändern) — lokal speichern UND an die Haus-Mitglieder pushen. Stempelt
 * `updatedAt` frisch (jeder Speichervorgang gewinnt LWW gegen den Vorstand).
 */
export function setMemberRoomRights(
  spaceId: string,
  roomId: string,
  memberDeviceId: string,
  rights: RoomCloudRights,
): RoomCloudRightRecord {
  const record: RoomCloudRightRecord = {
    spaceId,
    id: roomRightId(roomId, memberDeviceId),
    updatedAt: nowIso(),
    roomId,
    memberDeviceId,
    canSee: rights.canSee,
    canUpload: rights.canUpload,
    canDelete: rights.canDelete,
  };
  const isNew = !getMemberRoomRights(spaceId, roomId, memberDeviceId);
  internalSaveRecord(record);
  broadcastToSpace(spaceId, {
    kind: 'space-room-rights',
    op: isNew ? 'add' : 'update',
    space_id: spaceId,
    record,
    ts: nowIso(),
  });
  return record;
}

/**
 * Gründer/Verwalter-Action: einem Mitglied den Zugriff auf einen Raum ganz
 * entziehen — lokal entfernen + Lösch-Notiz + an die Mitglieder pushen.
 */
export function removeMemberRoomRights(
  spaceId: string,
  roomId: string,
  memberDeviceId: string,
): void {
  const id = roomRightId(roomId, memberDeviceId);
  markTombstone(STORE.pot, id);
  internalRemoveRecord(id);
  broadcastToSpace(spaceId, {
    kind: 'space-room-rights',
    op: 'remove',
    space_id: spaceId,
    record_id: id,
    ts: nowIso(),
  });
}

// ── Schnappschuss (Catch-up beim Haus-Öffnen / Beitritt) ──────────────────────

function buildSnapshot(spaceId: string): RoomRightsSnapshotMessage {
  return {
    kind: 'space-room-rights',
    op: 'snapshot',
    space_id: spaceId,
    records: readRoomRights(spaceId),
    tombstones: exportTombstones([STORE.pot]),
    ts: nowIso(),
  };
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken. */
function pruneTombstoned(): void {
  const all = safeRead();
  const keep = all.filter((r) => !isResurrection(STORE.pot, r.id, ts(r.updatedAt)));
  if (keep.length !== all.length) {
    safeWrite(keep);
    dispatch();
  }
}

/**
 * Beim Öffnen eines Hauses die Raum-Rechte P2P nachfragen — jedes online
 * erreichbare Mitglied antwortet mit seinem Schnappschuss (LWW-Merge beim
 * Empfänger). Fire-and-forget.
 */
export function requestRoomRights(spaceId: string): void {
  const me = loadIdentity()?.deviceId ?? '';
  if (!me) return;
  broadcastToSpace(spaceId, {
    kind: 'space-room-rights',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: nowIso(),
  });
}

// ── Empfangs-Verarbeitung (aufgerufen aus use-inbox-listener) ─────────────────

export async function applyIncomingRoomRights(message: RoomRightsMessage): Promise<void> {
  if (!message || !message.space_id) return;
  switch (message.op) {
    case 'add':
    case 'update': {
      if (message.record) internalSaveRecord(message.record);
      break;
    }
    case 'remove': {
      if (message.record_id) {
        internalRemoveRecord(message.record_id, Date.parse(message.ts) || Date.now());
      }
      break;
    }
    case 'request': {
      const target = message.requester_id;
      if (target && target !== (loadIdentity()?.deviceId ?? '')) {
        sendSpaceSync(target, buildSnapshot(message.space_id)).catch(() => {});
      }
      break;
    }
    case 'snapshot': {
      mergeTombstones(message.tombstones);
      for (const rec of message.records) internalSaveRecord(rec);
      pruneTombstoned();
      break;
    }
  }
}
