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
  type TombstoneBundle,
} from "@/app/lib/device-sync-tombstones";
import {
  createSpaceIndexDeleteProof,
  verifySpaceIndexDeleteProof,
  type SpaceIndexDeleteProof,
} from "@/app/lib/space-cloud-index-delete-signature";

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
  /** Bei remove gesetzt (Bestands-Form; für sich allein nicht mehr annehmbar). */
  record_id?: string;
  /** 944b: Bei remove der unterschriebene Lösch-Nachweis — ohne ihn passiert nichts. */
  deletion?: SpaceIndexDeleteProof;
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
  /**
   * Unsignierte Lösch-Notizen. Werden nur noch MITGESCHICKT, damit Geräte vor
   * 944b Löschungen weiterhin mitbekommen — beim Empfang nimmt sie hier niemand
   * mehr an (sie sind frei erfindbar, siehe `deletions`).
   */
  tombstones: TombstoneBundle;
  /** 944b: die unterschriebenen Lösch-Nachweise dieses Hauses. */
  deletions?: SpaceIndexDeleteProof[];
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

// ── Lösch-Archiv (944b) ───────────────────────────────────────────────────────
//
// Die unterschriebenen Lösch-Nachweise, die wir selbst ausgestellt oder als
// gültig übernommen haben. Sie sind der Ersatz für die frei erfindbare
// Lösch-Notiz auf dem Draht: nur mit einem solchen Nachweis wandert eine
// Löschung zu einem Mitglied, das gerade offline war (Schnappschuss).

const DELETIONS_KEY = 'aregoland_space_index_deletions';

/**
 * Obergrenze des Archivs (neueste zuerst) — wie beim Entzugs-Archiv der
 * Raum-Rechte (898). Länger als die 180 Tage der Lösch-Notizen muss ein Nachweis
 * nicht überleben: danach kann kein so alter Datensatz mehr auftauchen. Läuft
 * ein sehr betriebsames Haus über den Deckel, fällt der ÄLTESTE Nachweis aus dem
 * Archiv — die Löschung selbst bleibt lokal bestehen (Lösch-Notiz), nur das
 * Weiterreichen an ein lange offline gewesenes Gerät entfällt.
 */
const MAX_DELETIONS = 500;
const DELETION_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

function readDeletions(): SpaceIndexDeleteProof[] {
  return safeRead<SpaceIndexDeleteProof>(DELETIONS_KEY);
}

/** Nachweis ins Archiv legen (neueste zuerst, je Eintrag nur der jüngste). */
function storeDeletionProof(proof: SpaceIndexDeleteProof): void {
  const at = Date.parse(proof.deleted_at) || 0;
  const sameRecord = (p: SpaceIndexDeleteProof) =>
    p.space_id === proof.space_id && p.record_kind === proof.record_kind && p.record_id === proof.record_id;
  const existing = readDeletions();
  if (existing.some((p) => sameRecord(p) && (Date.parse(p.deleted_at) || 0) >= at)) return;
  const cutoff = Date.now() - DELETION_RETENTION_MS;
  const kept = [proof, ...existing.filter((p) => !sameRecord(p))]
    .filter((p) => (Date.parse(p.deleted_at) || 0) >= cutoff)
    .sort((a, b) => (Date.parse(b.deleted_at) || 0) - (Date.parse(a.deleted_at) || 0))
    .slice(0, MAX_DELETIONS);
  safeWrite(DELETIONS_KEY, kept);
}

/** Die archivierten Lösch-Nachweise eines Hauses (für den Schnappschuss). */
function deletionsForSpace(spaceId: string): SpaceIndexDeleteProof[] {
  return readDeletions().filter((p) => p.space_id === spaceId);
}

/**
 * User-Action: einen Record lokal entfernen UND die Löschung an die Mitglieder
 * pushen. Die Löschung trägt seit 944b einen unterschriebenen Nachweis (Konto-
 * Schlüssel-Kette) — ohne ihn nimmt sie kein anderes Gerät mehr an.
 *
 * Kommt kein Nachweis zustande (kein Konto-Schlüssel/keine Beglaubigung), wird
 * die Löschung trotzdem LOKAL vollzogen: die Bytes sind beim Anbieter dann schon
 * weg, ein Index-Eintrag ins Leere wäre der schlimmere Zustand. Sie wandert nur
 * nicht — anders als bei den Raum-Rechten (898), wo eine nicht-wandernde
 * Änderung eine Rechte-Lage vortäuschen würde, die es nicht gibt.
 */
export async function removeAndBroadcastSpaceRecord(
  kind: SpaceIndexKind,
  spaceId: string,
  id: string,
): Promise<void> {
  const deletedAt = nowIso();
  const at = Date.parse(deletedAt) || Date.now();
  // Den Bereich VOR dem Entfernen auflösen — danach ist der Eintrag weg und die
  // Ordner-Kette nicht mehr zu laufen. Lazy geladen, weil `space-room-cloud`
  // seinerseits aus DIESEM Modul liest (Import-Ring).
  let roomId: string | null = null;
  try {
    const { resolveRoomForIndexRecord } = await import("@/app/lib/space-room-cloud");
    roomId = resolveRoomForIndexRecord(spaceId, kind, id).roomId;
  } catch { /* Bereich nicht auflösbar → als „kein Raum" unterschreiben */ }
  const deletion = await createSpaceIndexDeleteProof({ spaceId, kind, recordId: id, roomId, deletedAt });
  // 370: die lokale Löschung hinterlässt eine Lösch-Notiz, sonst belebt ein
  // späterer Schnappschuss eines anderen Mitglieds den Eintrag wieder.
  internalRemoveSpaceRecord(kind, id, at);
  if (deletion) storeDeletionProof(deletion);
  broadcastToSpace(spaceId, {
    kind: 'space-cloud-index',
    op: 'remove',
    space_id: spaceId,
    record_kind: kind,
    record_id: id,
    ...(deletion ? { deletion } : {}),
    ts: deletedAt,
  });
}

// ── Schnappschuss (Catch-up beim Haus-Öffnen / Beitritt) ──────────────────────

/**
 * Byte-Budget je Schnappschuss-Nachricht (roh, vor Base64 + Envelope). Der
 * Haus-Sync nimmt höchstens 1 MiB Body an (`SPACE_SYNC_MAX_BODY_BYTES`) — ein
 * ungeteilter Schnappschuss eines großen Hauses reißt das Limit und geht STILL
 * verloren. Mit den Lösch-Nachweisen (je ~1 KB) gilt das erst recht, darum wie
 * bei den Raum-Rechten (898) in mehrere Nachrichten geteilt.
 */
const SNAPSHOT_BUDGET_BYTES = 300_000;

function chunkBySize<T>(items: readonly T[], budget: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const item of items) {
    const s = JSON.stringify(item)?.length ?? 0;
    if (cur.length > 0 && size + s > budget) { out.push(cur); cur = []; size = 0; }
    cur.push(item);
    size += s;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Pro-Haus-Schnappschuss als Folge von Nachrichten: erst die unterschriebenen
 * Lösch-Nachweise, dann die Datensätze (je Record-Art gestückelt). Jede
 * Teil-Nachricht ist für sich gültig und mergebar — die Reihenfolge ist
 * unerheblich, weil beide Seiten den Zeit-Anker vergleichen (Lösch-Notiz gegen
 * `updatedAt`). Die unsignierten Lösch-Notizen hängen an der ERSTEN Nachricht
 * und sind reine Rücksicht auf Geräte vor 944b.
 */
function buildSpaceSnapshots(spaceId: string): SpaceCloudIndexSnapshotMessage[] {
  const head = { kind: 'space-cloud-index' as const, op: 'snapshot' as const, space_id: spaceId };
  const out: SpaceCloudIndexSnapshotMessage[] = [];
  for (const deletions of chunkBySize(deletionsForSpace(spaceId), SNAPSHOT_BUDGET_BYTES)) {
    out.push({ ...head, records: {}, tombstones: {}, deletions, ts: nowIso() });
  }
  for (const kind of SPACE_INDEX_KINDS) {
    const items = readSpaceRecords(kind, spaceId);
    if (items.length === 0) continue;
    for (const chunk of chunkBySize(items, SNAPSHOT_BUDGET_BYTES)) {
      const records: SpaceIndexSnapshotRecords = {};
      records[kind] = chunk;
      out.push({ ...head, records, tombstones: {}, deletions: [], ts: nowIso() });
    }
  }
  if (out.length === 0) out.push({ ...head, records: {}, tombstones: {}, deletions: [], ts: nowIso() });
  out[0].tombstones = exportTombstones(ALL_POTS);
  return out;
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
 * 944b — das Empfangs-Gate für EINE Löschung: sie zählt nur, wenn ihr Nachweis
 * die Unterschrift trägt UND der Unterzeichner in dem betroffenen Bereich
 * löschen durfte. Beides wird lokal entschieden: die Unterschrift über die
 * Konto-Schlüssel-Kette, die Berechtigung über die eigene (seit 898 selbst
 * signierte) Rechte-Lage.
 *
 * Angewandt heißt: Lösch-Notiz auf den SIGNIERTEN Zeitpunkt + Eintrag weg +
 * Nachweis ins Archiv (damit wir die Löschung selbst weiterreichen können).
 */
async function applyVerifiedDeletion(
  proof: SpaceIndexDeleteProof | undefined,
  spaceId: string,
  now: number,
): Promise<boolean> {
  if (!proof || typeof proof !== 'object') return false;
  if (!isKnownKind(proof.record_kind)) return false;
  if (!(await verifySpaceIndexDeleteProof(proof, { spaceId, now }))) return false;
  const at = Date.parse(proof.deleted_at) || now;
  // Lazy geladen — `space-room-cloud` liest seinerseits aus DIESEM Modul.
  const { mayDeviceDeleteIndexRecord } = await import("@/app/lib/space-room-cloud");
  const allowed = mayDeviceDeleteIndexRecord({
    spaceId,
    kind: proof.record_kind,
    recordId: proof.record_id,
    claimedRoomId: proof.room_id,
    signerDeviceId: proof.signer_id,
    at,
  });
  if (!allowed) return false;
  // Gegenrichtung zum Replay-Schutz: liegt bei uns ein NEUERER Datensatz (der
  // Eintrag wurde nach der Löschung neu angelegt), darf ein — echt signierter,
  // aber alter — Nachweis ihn nicht abräumen.
  const local = readSpaceRecord(proof.record_kind, proof.record_id);
  if (local && ts(local.updatedAt) > at) return true;
  internalRemoveSpaceRecord(proof.record_kind, proof.record_id, at);
  storeDeletionProof(proof);
  return true;
}

/**
 * Eine über die Haus-Sync eingetroffene Index-Nachricht verarbeiten:
 *  - add/update → LWW-Merge in die lokale Ablage
 *  - remove     → nur mit gültigem Lösch-Nachweis (944b): Löschung + Lösch-Notiz
 *  - request    → mit dem eigenen Schnappschuss an den Anfrager antworten
 *  - snapshot   → erst die Lösch-Nachweise, dann die Records per LWW mergen,
 *                 verdeckte lokale Einträge entfernen. Die unsignierten
 *                 Lösch-Notizen des Pakets werden NICHT übernommen (944b).
 */
export async function applyIncomingSpaceCloudIndex(message: SpaceCloudIndexMessage): Promise<void> {
  if (!message || !message.space_id) return;
  const now = Date.now();
  switch (message.op) {
    case 'add':
    case 'update': {
      if (!isKnownKind(message.record_kind)) return;
      if (message.record) internalSaveSpaceRecord(message.record_kind, message.record);
      break;
    }
    case 'remove': {
      // Ohne gültigen Nachweis passiert NICHTS — die frühere Bestands-Form
      // (nur `record_id`) ist für sich allein nicht mehr annehmbar, sonst wäre
      // die Unterschrift wertlos.
      await applyVerifiedDeletion(message.deletion, message.space_id, now);
      break;
    }
    case 'request': {
      // Mit dem eigenen Schnappschuss direkt an den Anfrager antworten.
      const target = message.requester_id;
      if (target && target !== (loadIdentity()?.deviceId ?? '')) {
        for (const snap of buildSpaceSnapshots(message.space_id)) {
          await sendSpaceSync(target, snap).catch(() => {});
        }
      }
      break;
    }
    case 'snapshot': {
      // Erst die Löschungen (setzen die Lösch-Notizen), dann die Datensätze — so
      // kann ein im selben Schnappschuss mitgeschickter alter Datensatz einen
      // gelöschten Eintrag nicht wiederbeleben. Das Ergebnis hängt NICHT an
      // dieser Reihenfolge (beide Seiten vergleichen den Zeit-Anker), sie ist
      // die zweite Sicherung.
      for (const proof of Array.isArray(message.deletions) ? message.deletions : []) {
        await applyVerifiedDeletion(proof, message.space_id, now);
      }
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
