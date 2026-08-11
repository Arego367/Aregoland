/**
 * Haus-Wolke-Index-Sync — der Metadaten-Index der HAUS-Wolke (Ordner, Dateien,
 * alte Versionen, Schlagwörter, Aufbewahrungs-Einstellungen) lebt künftig lokal
 * auf den Geräten der Mitglieder und gleicht sich P2P über die bestehende
 * HAUS-Sync (`sendSpaceSync` / der opake `space_sync_enc`-Envelope, libsignal
 * 1:1, gleicher Kanal wie Ordner-Schlüssel- und Delegations-Verteilung) zwischen
 * den Mitgliedern ab (Aufgabe 524a, Schritt A5).
 *
 * Hintergrund (Aras-Entscheidung 521, Verstoß 1+2): Bislang hielt der Server
 * diesen Index in den `space_cloud_*`-Tabellen (Klartext-/Ciphertext-Dateinamen,
 * Ordner-Hierarchie, Versionen, Tags …). Das verstößt gegen die EISERNE REGEL
 * „der Server speichert nichts" — schon ein verschlüsselter Index wäre
 * Server-Wissen. Hier wird der Index zur reinen Mitglieder-Sync-Domäne: jedes
 * Gerät hält den Index lokal; wer beitritt oder nach Offline-Phase wiederkommt,
 * zieht ihn P2P über einen Schnappschuss vom Haus (Gründer + andere Mitglieder).
 * Die Datei-BYTES liegen weiter beim externen Anbieter; nur die Metadaten wandern.
 *
 * Unterschied zur NUTZER-Wolke (`cloud-index-sync.ts`, A1-A4): dort sync't der
 * Index NUR zwischen den eigenen Geräten desselben Nutzers über `device-sync`.
 * Hier sync't er zwischen VERSCHIEDENEN Nutzern (den Haus-Mitgliedern) über die
 * Haus-Sync — der Transport ist ein anderer, das LWW-/Tombstone-Muster identisch.
 *
 * Namen liegen im Index im KLARTEXT (die lokale Wahrheit des Mitglieds); auf der
 * Wire schützt sie der libsignal-Envelope der Haus-Sync. Der Server sieht nur
 * `space_id` (Routing) + Ciphertext, nie den Index-Inhalt.
 *
 * Töpfe (alle in localStorage, ein Topf je Record-Art; alle Häuser gemischt,
 * gefiltert über das `spaceId`-Feld):
 *  - `aregoland_space_index_folders`  — SpaceIndexFolderRecord[]
 *  - `aregoland_space_index_files`    — SpaceIndexFileRecord[]
 *  - `aregoland_space_index_versions` — SpaceIndexFileVersionRecord[]
 *  - `aregoland_space_index_tags`     — SpaceIndexFileTagRecord[]
 *  - `aregoland_space_index_settings` — SpaceIndexSettingsRecord[]  (id = spaceId)
 *  - `aregoland_space_index_delete_requests` — SpaceIndexFileDeleteRequestRecord[] (548f)
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt` pro Datensatz; Lösch-Notizen
 * (Tombstones, Aufgabe 370) verhindern die Wiederbelebung gelöschter Einträge
 * über einen Schnappschuss. Record-Ids sind hausübergreifend eindeutig
 * (Server-UUIDs für Ordner/Dateien/Versionen, `${fileId}:${tag}` für Tags,
 * `spaceId` für die Einstellungen) — die Tombstone-Töpfe sind daher global.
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

// ── Record-Typen ─────────────────────────────────────────────────────────────
//
// Alle Records tragen `spaceId` (Haus-Zugehörigkeit / Snapshot-Filter), `id`
// (hausübergreifend eindeutiger Schlüssel) und `updatedAt` (ISO, echter
// Änderungs-Zeitpunkt für LWW).

interface SpaceIndexBase {
  spaceId: string;
  id: string;
  updatedAt: string;
}

/** Ordner der Haus-Wolke (Server: space_cloud_folders). */
export interface SpaceIndexFolderRecord extends SpaceIndexBase {
  parentFolderId: string | null;
  name: string;
  createdByDeviceId: string;
  createdAt: string;
}

/** Datei der Haus-Wolke (Server: space_cloud_files). Bytes bleiben beim Anbieter. */
export interface SpaceIndexFileRecord extends SpaceIndexBase {
  folderId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: string;
  storageKey: string;
  createdByDeviceId: string;
  createdAt: string;
  /** MLS-Epoch der Verschlüsselung (1224a) — null = Klartext/Ordner-Schlüssel. */
  mlsEpoch: number | null;
  /** Ordner-Schlüssel-Generation (418g) — null = nicht so verschlüsselt. */
  folderKeyId: string | null;
  /** ISO-Datum „darf ab dann gelöscht werden" (1226b). */
  deletableAfter: string | null;
  /** Cross-Owner-Audit-Spur (1226b): an dieses Mitglied ausgeliefert. */
  recipientDeviceId: string | null;
  recipientUserFileId: string | null;
  recipientReceivedAt: string | null;
  /** ISO-Timestamp wenn im Papierkorb, sonst null (1242). */
  deletedAt: string | null;
  /** Per-Datei-Retention-Override (1243); null = Default aus den Haus-Settings. */
  retentionMode: 'all' | 'count' | 'days' | null;
  retentionValue: number | null;
}

/** Alte (archivierte) Version einer Haus-Datei (Server: space_cloud_file_versions). */
export interface SpaceIndexFileVersionRecord extends SpaceIndexBase {
  fileId: string;
  storageProvider: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  mlsEpoch: number | null;
  folderKeyId: string | null;
  createdByDeviceId: string;
  createdAt: string;
  archivedAt: string;
}

/** Ein Schlagwort an einer Haus-Datei (Server: space_cloud_file_tags). id = `${fileId}:${tag}`. */
export interface SpaceIndexFileTagRecord extends SpaceIndexBase {
  fileId: string;
  tag: string;
}

/** Aufbewahrungs-Einstellungen eines Hauses (Server: space_cloud_settings). id = spaceId. */
export interface SpaceIndexSettingsRecord extends SpaceIndexBase {
  defaultRetentionMode: 'all' | 'count' | 'days';
  defaultRetentionValue: number | null;
}

/**
 * 548f: Lösch-Antrag eines Mitglieds an die Haus-Admins (früher Server:
 * space_cloud_file_delete_requests). Ein Mitglied (z.B. der Empfänger einer
 * Cross-Owner-Kopie) bittet das Absender-Haus, SEINE Kopie der Datei zu löschen
 * (DSGVO). Wandert über die Haus-Sync wie jeder andere Index-Record (LWW); die
 * Entscheidung der Admins (accept/reject) ist nur ein neuer `updatedAt`-Stempel
 * desselben Records. id = client-erzeugte Antrag-UUID.
 */
export interface SpaceIndexFileDeleteRequestRecord extends SpaceIndexBase {
  spaceFileId: string;
  requestedByDeviceId: string;
  reason: string;
  status: 'pending' | 'accepted' | 'rejected';
  decidedByDeviceId: string;
  decidedAt: string;
  decidedReason: string;
  createdAt: string;
}

export type SpaceIndexRecord =
  | SpaceIndexFolderRecord
  | SpaceIndexFileRecord
  | SpaceIndexFileVersionRecord
  | SpaceIndexFileTagRecord
  | SpaceIndexSettingsRecord
  | SpaceIndexFileDeleteRequestRecord;

export type SpaceIndexKind =
  | 'folder'
  | 'file'
  | 'fileVersion'
  | 'fileTag'
  | 'settings'
  | 'fileDeleteRequest';

/** Schnappschuss-Nutzlast: pro Record-Art ein Array (leere Arten dürfen fehlen). */
export type SpaceIndexSnapshotRecords = Partial<Record<SpaceIndexKind, SpaceIndexRecord[]>>;

// ── Topf-Registry: Kind → Storage-Key, Lösch-Notiz-Topf, UI-Event ────────────

interface StoreMeta {
  key: string;
  pot: string;     // Lösch-Notiz-Topf (Aufgabe 370)
  notify: string;  // UI-Reaktivitäts-Event
}

const STORE: Record<SpaceIndexKind, StoreMeta> = {
  folder:      { key: 'aregoland_space_index_folders',  pot: 'spaceidx_folder',   notify: 'aregoland-space-index-folders-changed' },
  file:        { key: 'aregoland_space_index_files',    pot: 'spaceidx_file',     notify: 'aregoland-space-index-files-changed' },
  fileVersion: { key: 'aregoland_space_index_versions', pot: 'spaceidx_version',  notify: 'aregoland-space-index-versions-changed' },
  fileTag:     { key: 'aregoland_space_index_tags',     pot: 'spaceidx_tag',      notify: 'aregoland-space-index-tags-changed' },
  settings:    { key: 'aregoland_space_index_settings', pot: 'spaceidx_settings', notify: 'aregoland-space-index-settings-changed' },
  fileDeleteRequest: { key: 'aregoland_space_index_delete_requests', pot: 'spaceidx_delreq', notify: 'aregoland-space-index-delete-requests-changed' },
};

export const SPACE_INDEX_KINDS = Object.keys(STORE) as SpaceIndexKind[];
const ALL_POTS = SPACE_INDEX_KINDS.map((k) => STORE[k].pot);
const KNOWN_KINDS = new Set<string>(SPACE_INDEX_KINDS);

/**
 * 944a: True nur für die hier im Code festgelegten Record-Arten. Die Art aus dem
 * Paket wählt den Speicher-Topf aus — ohne diese Schranke benennte der Absender
 * den Topf selbst (`STORE['__proto__']` liefert das Prototyp-Objekt, `STORE[x]`
 * einer unbekannten Art `undefined`, beides mit Müll-Schreibvorgängen bzw.
 * einem stillen Abbruch der ganzen Nachricht als Folge). `Set.has` statt
 * Objekt-Zugriff, damit `__proto__`/`constructor` nicht durchrutschen.
 */
function isKnownKind(kind: unknown): kind is SpaceIndexKind {
  return typeof kind === 'string' && KNOWN_KINDS.has(kind);
}

// ── Transport-Nutzlast (reist über den Haus-Sync-Envelope) ───────────────────
//
// `kind` diskriminiert sie vom Voll-Sync (kein `kind`), Ordner-Schlüssel
// (`cloud-folder-key`) und Delegation (`cloud-delegation`). `space_id` ist die
// Klartext-Routing-Hilfe, die der Envelope ohnehin braucht.

interface SpaceCloudIndexOpMessage {
  kind: 'space-cloud-index';
  op: 'add' | 'update' | 'remove';
  space_id: string;
  record_kind: SpaceIndexKind;
  /** Bei add/update gesetzt; bei remove leer. */
  record?: SpaceIndexRecord;
  /** Bei remove gesetzt. */
  record_id?: string;
  ts: string;
}

interface SpaceCloudIndexRequestMessage {
  kind: 'space-cloud-index';
  op: 'request';
  space_id: string;
  /** Wer den Schnappschuss anfragt — dorthin geht die Antwort. */
  requester_id: string;
  ts: string;
}

interface SpaceCloudIndexSnapshotMessage {
  kind: 'space-cloud-index';
  op: 'snapshot';
  space_id: string;
  records: SpaceIndexSnapshotRecords;
  tombstones: TombstoneBundle;
  ts: string;
}

export type SpaceCloudIndexMessage =
  | SpaceCloudIndexOpMessage
  | SpaceCloudIndexRequestMessage
  | SpaceCloudIndexSnapshotMessage;

/** True, wenn ein entschlüsselter Sync-Payload eine Haus-Wolke-Index-Nachricht ist. */
export function isSpaceCloudIndexMessage(payload: unknown): payload is SpaceCloudIndexMessage {
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-cloud-index';
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

/** Stempelt ein Objekt mit `updatedAt = jetzt`. */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  return { ...obj, updatedAt: nowIso() };
}

/** Vergleicht zwei `updatedAt`-Werte. Fehlend → epoch (= verliert immer). */
function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: string, list: unknown): void {
  localStorage.setItem(key, JSON.stringify(list));
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Lese-Helfer für Konsumenten (space-cloud-api) ────────────────────────────

/** Alle Records einer Art eines Hauses aus der lokalen Ablage. */
export function readSpaceRecords<T extends SpaceIndexRecord = SpaceIndexRecord>(
  kind: SpaceIndexKind,
  spaceId: string,
): T[] {
  return safeRead<T>(STORE[kind].key).filter((r) => r.spaceId === spaceId);
}

/** Ein einzelner Record nach id, oder undefined. */
export function readSpaceRecord<T extends SpaceIndexRecord = SpaceIndexRecord>(
  kind: SpaceIndexKind,
  id: string,
): T | undefined {
  return safeRead<T>(STORE[kind].key).find((r) => r.id === id);
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/** True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. */
export function internalSaveSpaceRecord(kind: SpaceIndexKind, record: SpaceIndexRecord): boolean {
  const meta = STORE[kind];
  if (isResurrection(meta.pot, record.id, ts(record.updatedAt))) return false;
  const all = safeRead<SpaceIndexRecord>(meta.key);
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(meta.pot, record.id);
  safeWrite(meta.key, all);
  dispatch(meta.notify);
  return true;
}

export function internalRemoveSpaceRecord(
  kind: SpaceIndexKind,
  id: string,
  deletedAtMs = Date.now(),
): boolean {
  const meta = STORE[kind];
  markTombstone(meta.pot, id, deletedAtMs);
  const all = safeRead<SpaceIndexRecord>(meta.key);
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(meta.key, filtered);
  dispatch(meta.notify);
  return true;
}

// ── Empfänger-Auflösung + Broadcast über die Haus-Sync ────────────────────────

/**
 * Die aktuellen Mitglieder-DeviceIds eines Hauses aus der lokalen Space-Ablage,
 * ohne das eigene Gerät (an sich selbst sendet man nichts). Der Gründer ist über
 * `founderId` mit dabei, falls er nicht ohnehin in der Mitglieder-Liste steht.
 */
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

/** Eine Index-Nachricht an alle Mitglieder eines Hauses pushen (fire-and-forget). */
function broadcastToSpace(spaceId: string, message: SpaceCloudIndexMessage): void {
  for (const recipient of spaceRecipients(spaceId)) {
    sendSpaceSync(recipient, message).catch(() => {});
  }
}

// ── Schreib-Helfer für Konsumenten (space-cloud-api) ──────────────────────────

/**
 * User-Action: einen Record lokal speichern UND an die Haus-Mitglieder pushen.
 * Stempelt `updatedAt`, falls noch nicht gesetzt. `mode='add'` ist nur ein
 * Hinweis für den Empfänger; die Merge-Logik ist identisch (LWW).
 */
export function saveAndBroadcastSpaceRecord(
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
  mode: 'add' | 'update' = 'update',
): void {
  const stamped = record.updatedAt ? record : stampUpdatedAt(record);
  internalSaveSpaceRecord(kind, stamped);
  broadcastToSpace(stamped.spaceId, {
    kind: 'space-cloud-index',
    op: mode === 'add' ? 'add' : 'update',
    space_id: stamped.spaceId,
    record_kind: kind,
    record: stamped,
    ts: nowIso(),
  });
}

/** User-Action: einen Record lokal entfernen UND die Löschung an die Mitglieder pushen. */
export function removeAndBroadcastSpaceRecord(
  kind: SpaceIndexKind,
  spaceId: string,
  id: string,
): void {
  // 370: lokale Löschung hinterlässt eine Lösch-Notiz, sonst belebt ein späterer
  // Schnappschuss eines anderen Mitglieds den Eintrag wieder.
  markTombstone(STORE[kind].pot, id);
  internalRemoveSpaceRecord(kind, id);
  broadcastToSpace(spaceId, {
    kind: 'space-cloud-index',
    op: 'remove',
    space_id: spaceId,
    record_kind: kind,
    record_id: id,
    ts: nowIso(),
  });
}

// ── Schnappschuss (Catch-up beim Haus-Öffnen / Beitritt) ──────────────────────

/** Pro-Haus-Schnappschuss aus dem lokalen Index bauen (alle Arten + Lösch-Notizen). */
function buildSpaceSnapshot(spaceId: string): SpaceCloudIndexSnapshotMessage {
  const records: SpaceIndexSnapshotRecords = {};
  for (const kind of SPACE_INDEX_KINDS) {
    records[kind] = readSpaceRecords(kind, spaceId);
  }
  return {
    kind: 'space-cloud-index',
    op: 'snapshot',
    space_id: spaceId,
    records,
    tombstones: exportTombstones(ALL_POTS),
    ts: nowIso(),
  };
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (kein Re-Broadcast). */
function pruneTombstoned(): void {
  for (const kind of SPACE_INDEX_KINDS) {
    const meta = STORE[kind];
    const all = safeRead<SpaceIndexRecord>(meta.key);
    const keep = all.filter((r) => !isResurrection(meta.pot, r.id, ts(r.updatedAt)));
    if (keep.length !== all.length) {
      safeWrite(meta.key, keep);
      dispatch(meta.notify);
    }
  }
}

/**
 * Beim Öffnen eines Hauses den Wolke-Index P2P nachfragen — an alle Mitglieder
 * (jedes online erreichbare antwortet mit seinem Schnappschuss; der Empfänger
 * merged per LWW). Ersetzt den früheren Server-Abruf. Fire-and-forget.
 */
export function requestSpaceCloudIndex(spaceId: string): void {
  const me = loadIdentity()?.deviceId ?? '';
  if (!me) return;
  broadcastToSpace(spaceId, {
    kind: 'space-cloud-index',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: nowIso(),
  });
}

// ── Empfangs-Verarbeitung (aufgerufen aus use-inbox-listener) ─────────────────

/**
 * Eine über die Haus-Sync eingetroffene Index-Nachricht verarbeiten:
 *  - add/update → LWW-Merge in die lokale Ablage
 *  - remove     → lokale Löschung + Lösch-Notiz
 *  - request    → mit einem Schnappschuss des Hauses an den Anfrager antworten
 *  - snapshot   → fremde Lösch-Notizen (nur für die eigenen Töpfe, 944a) +
 *                 Records per LWW mergen, verdeckte lokale Einträge entfernen
 */
export async function applyIncomingSpaceCloudIndex(message: SpaceCloudIndexMessage): Promise<void> {
  if (!message || !message.space_id) return;
  switch (message.op) {
    case 'add':
    case 'update': {
      if (!isKnownKind(message.record_kind)) return;
      if (message.record) internalSaveSpaceRecord(message.record_kind, message.record);
      break;
    }
    case 'remove': {
      if (!isKnownKind(message.record_kind)) return;
      if (message.record_id) {
        internalRemoveSpaceRecord(message.record_kind, message.record_id, Date.parse(message.ts) || Date.now());
      }
      break;
    }
    case 'request': {
      // Mit dem eigenen Schnappschuss direkt an den Anfrager antworten.
      const target = message.requester_id;
      if (target && target !== (loadIdentity()?.deviceId ?? '')) {
        sendSpaceSync(target, buildSpaceSnapshot(message.space_id)).catch(() => {});
      }
      break;
    }
    case 'snapshot': {
      // 944a: Lösch-Notizen NUR für die eigenen Töpfe des Wolke-Index. Das
      // Bündel ist nach Topf gegliedert und der Absender schreibt die
      // Topf-Namen selbst — ohne diese Grenze könnte jedes Haus-Mitglied über
      // einen Wolke-Schnappschuss in FREMDEN Bereichen (Kalender, Aufgaben)
      // löschen lassen. Die erlaubten Töpfe stehen fest in `ALL_POTS`, sie
      // kommen nie aus dem Paket.
      mergeTombstones(message.tombstones, ALL_POTS);
      const records: SpaceIndexSnapshotRecords =
        message.records && typeof message.records === 'object' ? message.records : {};
      for (const kind of SPACE_INDEX_KINDS) {
        const items = records[kind];
        if (!Array.isArray(items)) continue;
        for (const rec of items) {
          if (rec && typeof rec === 'object') internalSaveSpaceRecord(kind, rec);
        }
      }
      pruneTombstoned();
      break;
    }
  }
}
