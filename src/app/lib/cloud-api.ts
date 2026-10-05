/**
 * Aregoland — Wolke-API-Client (Aufgabe 1222c, Card 10.x Phase 1)
 *
 * Wrapper um die /user-cloud-folder- und /user-cloud-file-Endpoints (Sub b).
 * Alle Setz-Operationen tragen `x-aregoland-id`-Header + ECDSA-Signatur des
 * Owners — Pattern wie space-nodes.ts. GET-Endpunkte brauchen nur den
 * Header.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { encryptCloudName, decryptCloudName, decryptCloudUrl } from '@/app/lib/cloud-crypto';
import { decryptStringFromSender, isEncryptedRecipientName } from '@/app/lib/cross-owner-crypto';
// 524a A2/A3 — der Metadaten-Index der Nutzer-Wolke lebt lokal (cloud-index-sync.ts).
// A2: Die Lese-Pfade lesen index-first; der Server dient nur noch als Backfill-Quelle,
// solange der lokale Index für die jeweilige Sicht noch leer ist.
// A3: Die Schreib-Pfade spiegeln den Effekt zusätzlich in den Index und broadcasten
// ihn an die verknüpften Geräte (saveAndBroadcastRecord/removeAndBroadcastRecord).
// Beides verschwindet mit dem Server-Abbau in A6 — dann ist der Index die alleinige
// Quelle.
import {
  readRecords,
  readRecord,
  internalSaveRecord,
  saveAndBroadcastRecord,
  removeAndBroadcastRecord,
  stampUpdatedAt,
  type CloudIndexFolderRecord,
  type CloudIndexFileRecord,
  type CloudIndexFileVersionRecord,
  type CloudIndexFileTagRecord,
  type CloudIndexReplicaRecord,
  type CloudIndexSettingsRecord,
  type CloudIndexProviderAccountRecord,
} from '@/app/lib/cloud-index-sync';
// 524ax/A6b — die SECRET-Felder der Ordner-Provider-Kette (S3 secretKey,
// WebDAV/SFTP password/privateKey/passphrase) leben client-seitig kanonisch und
// syncen NUR P2P E2E zwischen den eigenen Geräten (cloud-folder-secret-sync.ts),
// nie über den Server. Mit A6b (524cs) ist das frühere parallele Server-Posting
// der Geheimnisse vollständig entfernt — der Server kennt sie nicht mehr.
import {
  setFolderProviderSecret,
  pruneFolderProviderSecrets,
  readFolderProviderSecrets,
  folderProviderSecretId,
  getFolderProviderSecret,
  getWalletAccountSecret,
  FOLDER_PROVIDER_SECRET_FIELDS,
} from '@/app/lib/cloud-folder-secret-sync';
// 524ay Wiring — Datei-Bytes wandern direkt Gerät↔Speicher (kein Server-Byte-
// Proxy): die Eigenbau-StorageAdapter (S3-SigV4 / WebDAV / Google-Drive-PKCE)
// plus der wiederaufnehmbare, gedrosselte Transfer-Motor. Der Server-Proxy
// bleibt als graceful Fallback, bis A6b/524ak ihn löscht.
import {
  resolveStorageAdapter,
  isDirectTransferSupported,
  isClientSideProvider,
  StorageAdapterError,
  DESKTOP_SLOT_DEVICE_FIELD,
  desktopSlotDeviceId,
  isDesktopSlotForDevice,
  resolveDesktopSlotBinding,
  type StorageAdapter,
} from '@/app/lib/cloud-storage-adapter';
import { uploadFile, downloadFile, DEFAULT_CHUNK_SIZE } from '@/app/lib/cloud-transfer-engine';
import { md5Hex, expectedS3ETag } from '@/app/lib/md5';
import { notifyGuardiansIfChildCloudService } from '@/app/lib/parent-inbox';
import {
  type OffloadFilter,
  normalizeOffloadFilter,
  isOffloadFilterEmpty,
  fileMatchesOffloadFilter,
} from '@/app/lib/cloud-offload';
import { isDesktopShell } from '@/app/lib/desktop-updater';
import {
  TAURI_BRIDGE_URL_PREFIX,
  isTauri,
  parseBridgeUrl,
  readBlob as tauriReadBlob,
  writeBlob as tauriWriteBlob,
} from '@/app/lib/tauri-bridge';
import {
  DesktopCloudOfflineError,
  uploadToDesktopCloud,
  downloadFromDesktopCloud,
  deleteInDesktopCloud,
} from '@/app/lib/desktop-cloud-relay';

export { DesktopCloudOfflineError } from '@/app/lib/desktop-cloud-relay';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface CloudFolder {
  id: string;
  owner_device_id: string;
  parent_folder_id: string | null;
  name: string;
  storage_provider: string;
  storage_config: Record<string, unknown> | null;
  created_at: number;
  updated_at: number;
  /** 1224c: Lesezeichen-Modus (Card 10.1 Modell b). */
  bookmark_mode?: boolean;
}

export interface CloudFile {
  id: string;
  owner_device_id: string;
  folder_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  storage_provider: string;
  storage_key: string;
  created_at: number;
  /** 1224c: bei Lesezeichen-Datei gesetzt — externe Share-URL. */
  external_url?: string | null;
  /** 1226b: ISO-Datum „darf ab dann gelöscht werden" — optional. */
  deletable_after?: string | null;
  /** 1226b: Wenn gesetzt, ist dieser Eintrag eine Cross-Owner-Patient-Kopie
   *  aus einer Haus-Wolke. Download geht über den cross-owner-crypto-Pfad. */
  source_space_id?: string | null;
  source_space_file_id?: string | null;
  source_space_name?: string | null;
  received_at?: string | null;
  /** 1242: ISO-Timestamp wenn die Datei im Papierkorb liegt, sonst null. */
  deleted_at?: string | null;
  /** 1243: Per-Datei-Retention-Override. null = Default aus den Settings. */
  retention_mode?: 'all' | 'count' | 'days' | null;
  retention_value?: number | null;
  /** 1253: Freie Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
  /** 851 Stufe 2: Anbieter + Schlüssel des Spiegelbild-Companion-Objekts (10.21). */
  preview_storage_key?: string | null;
  preview_provider?: string | null;
}

// ── 1243: Versionierung (Card 10.17) ────────────────────────────────────────

export type RetentionMode = 'all' | 'count' | 'days';

export interface CloudFileVersion {
  id: string;
  file_id: string;
  storage_provider: string;
  storage_key: string;
  mime_type: string;
  size_bytes: number;
  /** Datum, an dem diese Version ursprünglich hochgeladen wurde. */
  created_at: string;
  /** Datum, an dem sie als „alte Version" archiviert wurde. */
  archived_at: string;
}

export interface FileVersionsResponse {
  file_id: string;
  current: CloudFile;
  versions: CloudFileVersion[];
  retention: { mode: RetentionMode; value: number | null; source: 'file' | 'default' };
}

export interface CloudSettings {
  default_retention_mode: RetentionMode;
  default_retention_value: number | null;
  /**
   * 524z Baustein 2 — max. Upload-Rate des Direkt-Transfers in Bytes/Sekunde.
   * 0/null = unbegrenzt. Rein client-seitig (kein Server), wirkt am Sendepfad
   * der Direkt-Übertragung (transfer-throttle.ts).
   */
  upload_rate_limit_bps: number | null;
  /**
   * 579 — max. Download-Rate des Direkt-Transfers in Bytes/Sekunde.
   * 0/null = unbegrenzt. Rein client-seitig (kein Server), wirkt am Empfangspfad
   * der Direkt-Übertragung (transfer-throttle.ts).
   */
  download_rate_limit_bps: number | null;
}

// ── 489a: Wolke-Statistik (Card 10.19) ──────────────────────────────────────

/** Datei-Typ-Kategorie für die Statistik. */
export type CloudStatsCategory = 'image' | 'video' | 'other';

export interface CloudStatsCount {
  files: number;
  bytes: number;
}

export type CloudStatsCategories = Record<CloudStatsCategory, CloudStatsCount>;

export interface CloudStatsBucket {
  files: number;
  bytes: number;
  categories: CloudStatsCategories;
}

export interface CloudFolderStats extends CloudStatsBucket {
  /** Top-Ordner-ID — der Client löst den (entschlüsselten) Namen lokal auf. */
  folder_id: string;
  /** Vom Client nachgereicht aus der entschlüsselten Ordner-Liste. */
  name?: string;
}

export interface CloudStats {
  owner: string;
  total: CloudStatsBucket;
  /** Pro Top-Ordner, absteigend nach Größe sortiert (Server). */
  folders: CloudFolderStats[];
}

export interface VersionUploadUrlResponse {
  file_id: string;
  version_id: string;
  storage_key: string;
  storage_provider: string;
  upload_url: string;
  candidates: UploadCandidate[];
}

// 366e — Datei-/Ordner-Namen reisen verschlüsselt (Grundsatz „Server sieht nur
// Ciphertext"). Beim Lesen den Klartext herstellen. Drei Formen: `enc:wn1:`
// (eigener Master-Key), `enc:pw1:` (Cross-Owner-Patient-Kopie, eigener
// Private-Key) und Alt-Klartext ohne Präfix. Fällt die Entschlüsselung aus
// (z. B. fremdes Gerät ohne Master-Key — derselbe Zustand, in dem auch der
// Inhalt unlesbar ist), zeigen wir ein Schloss-Symbol statt zu crashen.
const LOCKED_NAME = '🔒';

async function decryptUserName(owner: string, stored: string | null | undefined): Promise<string> {
  const value = stored ?? '';
  if (!value) return value;
  try {
    if (isEncryptedRecipientName(value)) {
      // 2952: auf einem Keystore-Gerät öffnet der Siegel-Schlüssel.
      const openingKey = getOpeningKey(loadIdentity());
      if (!openingKey) return LOCKED_NAME;
      return await decryptStringFromSender(openingKey, owner, value);
    }
    return await decryptCloudName(owner, value);
  } catch {
    return LOCKED_NAME;
  }
}

async function decryptCloudFolderName(owner: string, folder: CloudFolder): Promise<CloudFolder> {
  return { ...folder, name: await decryptUserName(owner, folder.name) };
}

async function decryptCloudFileName(owner: string, file: CloudFile): Promise<CloudFile> {
  const name = await decryptUserName(owner, file.name);
  const sourceSpaceName = file.source_space_name
    ? await decryptUserName(owner, file.source_space_name)
    : (file.source_space_name ?? null);
  // 366o: Lesezeichen-Adresse entschlüsseln. Scheitert die Entschlüsselung
  // (fremdes Gerät ohne Master-Key), bleibt der Ciphertext stehen — die UI
  // erkennt das Lesezeichen weiter an `external_url` (truthy), kann es aber
  // nicht öffnen, genau wie ein unlesbarer Datei-Inhalt. Alt-Klartext-
  // Adressen ohne Präfix reicht decryptCloudUrl unverändert durch.
  let externalUrl = file.external_url ?? null;
  if (externalUrl) {
    try {
      externalUrl = await decryptCloudUrl(owner, externalUrl);
    } catch {
      // Ciphertext belassen — Lesezeichen bleibt sichtbar, nur nicht öffenbar.
    }
  }
  return { ...file, name, source_space_name: sourceSpaceName, external_url: externalUrl };
}

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return items.sort((a, b) =>
    a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }));
}

async function jsonOrThrow(res: Response, op: string): Promise<unknown> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`${op}: non-json response (status ${res.status}, content-type "${ct}")`);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`${op}: ${data?.error ?? res.status}`);
  return data;
}

// ── 524a A2: Lokaler Wolke-Index ⇄ Server-Wire (Konverter + Backfill) ─────────
//
// Der lokale Index (cloud-index-sync.ts) hält Namen/Adressen im KLARTEXT und in
// camelCase; die Server-Wire-Form (CloudFolder/CloudFile/…) ist snake_case und
// trägt Namen verschlüsselt. Hier die beidseitige Übersetzung.
//
// Strategie (A2): Jede Lese-Funktion bildet ihr Ergebnis zuerst aus dem lokalen
// Index. Ist die jeweilige Sicht im Index leer, holt sie den Server-Stand als
// Quelle (Backfill in den Index, damit nichts verschwindet, solange der Index
// noch leer ist — `Tasks.md`/524a). Schlägt der Server-Aufruf fehl (z.B. nach
// dem Server-Abbau in A6), liefert die Funktion das — dann maßgebliche — leere
// Index-Ergebnis. Schreibwege (commit/rename/…) spiegeln in A3 in den Index;
// bis dahin gibt es ein schmales Fenster, in dem ein frisch am Server
// geschriebener Eintrag erst nach Geräte-Sync im Index auftaucht.

function indexToFolder(r: CloudIndexFolderRecord, owner: string): CloudFolder {
  return {
    id: r.id,
    owner_device_id: owner,
    parent_folder_id: r.parentFolderId,
    name: r.name,
    storage_provider: r.storageProvider,
    storage_config: r.storageConfig,
    created_at: r.createdAt,
    updated_at: Date.parse(r.updatedAt) || r.createdAt,
    bookmark_mode: r.bookmarkMode,
  };
}

function indexToFile(r: CloudIndexFileRecord, owner: string, tags: string[]): CloudFile {
  return {
    id: r.id,
    owner_device_id: owner,
    folder_id: r.folderId,
    name: r.name,
    mime_type: r.mimeType,
    size_bytes: r.sizeBytes,
    storage_provider: r.storageProvider,
    storage_key: r.storageKey,
    created_at: r.createdAt,
    external_url: r.externalUrl ?? null,
    deletable_after: r.deletableAfter ?? null,
    source_space_id: r.sourceSpaceId ?? null,
    source_space_file_id: r.sourceSpaceFileId ?? null,
    source_space_name: r.sourceSpaceName ?? null,
    received_at: r.receivedAt ?? null,
    deleted_at: r.deletedAt ?? null,
    retention_mode: r.retentionMode ?? null,
    retention_value: r.retentionValue ?? null,
    tags,
    preview_storage_key: r.previewStorageKey ?? null,
    preview_provider: r.previewProvider ?? null,
  };
}

function indexToVersion(r: CloudIndexFileVersionRecord): CloudFileVersion {
  return {
    id: r.id,
    file_id: r.fileId,
    storage_provider: r.storageProvider,
    storage_key: r.storageKey,
    mime_type: r.mimeType,
    size_bytes: r.sizeBytes,
    created_at: r.createdAt,
    archived_at: r.archivedAt,
  };
}

function indexToReplica(r: CloudIndexReplicaRecord): CloudFileReplica {
  // `online` ist Laufzeit-Präsenz und liegt bewusst NICHT im Index (A1). In A2
  // wird die Replica-Sicht ohnehin fast immer per Server-Backfill bedient (der
  // Index füllt sich erst mit den Schreibwegen in A3), wodurch der echte
  // Online-Status erhalten bleibt. Aus reinem Index-Stand: unbekannt = false.
  return {
    device_id: r.deviceId,
    status: r.status,
    updated_at: r.updatedAt,
    device_name: r.deviceName ?? null,
    online: false,
  };
}

function folderToIndex(f: CloudFolder): CloudIndexFolderRecord {
  return {
    id: f.id,
    updatedAt: new Date(f.updated_at || f.created_at || 0).toISOString(),
    parentFolderId: f.parent_folder_id,
    name: f.name, // bereits entschlüsselter Klartext
    storageProvider: f.storage_provider,
    storageConfig: f.storage_config,
    bookmarkMode: f.bookmark_mode,
    createdAt: f.created_at,
  };
}

function fileToIndex(f: CloudFile): CloudIndexFileRecord {
  return {
    id: f.id,
    updatedAt: new Date(f.created_at || 0).toISOString(),
    folderId: f.folder_id,
    name: f.name, // bereits entschlüsselter Klartext
    mimeType: f.mime_type,
    sizeBytes: f.size_bytes,
    storageProvider: f.storage_provider,
    storageKey: f.storage_key,
    createdAt: f.created_at,
    externalUrl: f.external_url ?? null,
    deletableAfter: f.deletable_after ?? null,
    sourceSpaceId: f.source_space_id ?? null,
    sourceSpaceFileId: f.source_space_file_id ?? null,
    sourceSpaceName: f.source_space_name ?? null,
    receivedAt: f.received_at ?? null,
    deletedAt: f.deleted_at ?? null,
    retentionMode: f.retention_mode ?? null,
    retentionValue: f.retention_value ?? null,
    previewStorageKey: f.preview_storage_key ?? null,
    previewProvider: f.preview_provider ?? null,
  };
}

/** Schlagwörter je Datei aus dem lokalen Tag-Topf. */
function readTagMap(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const t of readRecords<CloudIndexFileTagRecord>('fileTag')) {
    const list = map.get(t.fileId);
    if (list) list.push(t.tag);
    else map.set(t.fileId, [t.tag]);
  }
  return map;
}

/** 524a A6a: aktuelle Tag-Liste einer Datei aus dem lokalen Index (sortiert). */
function tagsForFile(fileId: string): string[] {
  return readRecords<CloudIndexFileTagRecord>('fileTag')
    .filter((t) => t.fileId === fileId)
    .map((t) => t.tag)
    .sort();
}

/** Server-Datei + ihre Tags in den lokalen Index spiegeln (kein Re-Broadcast). */
function backfillFile(f: CloudFile): void {
  internalSaveRecord('file', fileToIndex(f));
  for (const tag of f.tags ?? []) {
    internalSaveRecord('fileTag', {
      id: `${f.id}:${tag}`,
      updatedAt: new Date(f.created_at || 0).toISOString(),
      fileId: f.id,
      tag,
    });
  }
}

// ── 524a A3: Schreibwege in den lokalen Index spiegeln + broadcasten ──────────
//
// Jede Schreib-Operation schreibt weiterhin an den Server (parallel, bis A6),
// spiegelt den Effekt aber zusätzlich in den lokalen Index und broadcastet ihn
// über device-sync an die verknüpften Geräte. Damit ist ein frisch geschriebener
// Eintrag SOFORT im Index sichtbar (schließt das A2-Lese-Fenster) und landet ohne
// Geräte-Sync-Verzögerung auf den anderen Geräten.
//
// Regeln:
//  - `updatedAt` wird auf JETZT gestempelt (LWW: dieses Gerät hat die Änderung
//    erzeugt) — daher `stampUpdatedAt(...)` statt der Server-Zeitstempel.
//  - Namen/Adressen kommen aus den KLARTEXT-Argumenten bzw. dem bestehenden
//    Index-Record — NIE aus der (für viele Endpunkte verschlüsselten) Server-
//    Antwort, sonst landete Ciphertext im Index.
//  - Patches auf einen noch nicht im Index liegenden Datensatz sind ein No-op;
//    der A2-Backfill holt den (bereits aktualisierten) Server-Stand beim nächsten
//    `list*`. Nach A6 existiert jeder Datensatz lokal, der Sonderfall entfällt.

function ownDeviceId(): string {
  return loadIdentity()?.deviceId ?? '';
}

/** Bestehenden Datei-Index-Record patchen + broadcasten (No-op, wenn nicht im Index). */
function patchFileIndex(fileId: string, patch: Partial<CloudIndexFileRecord>): void {
  const existing = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!existing) return;
  saveAndBroadcastRecord('file', stampUpdatedAt({ ...existing, ...patch }));
}

/** Bestehenden Ordner-Index-Record patchen + broadcasten (No-op, wenn nicht im Index). */
function patchFolderIndex(folderId: string, patch: Partial<CloudIndexFolderRecord>): void {
  const existing = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!existing) return;
  saveAndBroadcastRecord('folder', stampUpdatedAt({ ...existing, ...patch }));
}

/** Datei endgültig aus dem Index entfernen — inkl. ihrer Tags und alten Versionen. */
function purgeFileLocal(fileId: string): void {
  removeAndBroadcastRecord('file', fileId);
  for (const t of readRecords<CloudIndexFileTagRecord>('fileTag').filter((t) => t.fileId === fileId)) {
    removeAndBroadcastRecord('fileTag', t.id);
  }
  for (const v of readRecords<CloudIndexFileVersionRecord>('fileVersion').filter((v) => v.fileId === fileId)) {
    removeAndBroadcastRecord('fileVersion', v.id);
  }
}

/** Ordner + alle Nachfahren-Ordner + deren Dateien aus dem Index entfernen (Server kaskadiert). */
function cascadeDeleteFolderLocal(folderId: string): void {
  const folders = readRecords<CloudIndexFolderRecord>('folder');
  const remove = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentFolderId && remove.has(f.parentFolderId) && !remove.has(f.id)) {
        remove.add(f.id);
        grew = true;
      }
    }
  }
  for (const file of readRecords<CloudIndexFileRecord>('file')) {
    if (remove.has(file.folderId)) purgeFileLocal(file.id);
  }
  for (const id of remove) removeAndBroadcastRecord('folder', id);
}

/** Effektive Retention eines Index-Datensatzes (Per-Datei-Override vor Default). */
function retentionForIndex(
  file: CloudIndexFileRecord,
): { mode: RetentionMode; value: number | null; source: 'file' | 'default' } {
  if (file.retentionMode) {
    return { mode: file.retentionMode, value: file.retentionValue ?? null, source: 'file' };
  }
  const settings = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  return {
    mode: settings?.defaultRetentionMode ?? 'all',
    value: settings?.defaultRetentionValue ?? null,
    source: 'default',
  };
}

/** Wolke-Statistik komplett aus dem lokalen Index berechnen (= Server 489a). */
function computeStatsFromIndex(owner: string, files: CloudIndexFileRecord[]): CloudStats {
  const parentOf = new Map<string, string | null>();
  for (const f of readRecords<CloudIndexFolderRecord>('folder')) {
    parentOf.set(f.id, f.parentFolderId ?? null);
  }
  const topOf = (folderId: string): string => {
    let current = folderId;
    let safety = 64;
    while (safety-- > 0) {
      const parent = parentOf.get(current);
      if (!parent) break;
      current = parent;
    }
    return current;
  };
  const emptyCats = (): CloudStatsCategories => ({
    image: { files: 0, bytes: 0 },
    video: { files: 0, bytes: 0 },
    other: { files: 0, bytes: 0 },
  });
  const catOf = (mime: string): CloudStatsCategory =>
    mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'other';
  const total: CloudStatsBucket = { files: 0, bytes: 0, categories: emptyCats() };
  const byTop = new Map<string, CloudFolderStats>();
  for (const file of files) {
    const cat = catOf(file.mimeType || '');
    const size = file.sizeBytes || 0;
    total.files += 1;
    total.bytes += size;
    total.categories[cat].files += 1;
    total.categories[cat].bytes += size;
    const topId = topOf(file.folderId);
    let entry = byTop.get(topId);
    if (!entry) {
      entry = { folder_id: topId, files: 0, bytes: 0, categories: emptyCats() };
      byTop.set(topId, entry);
    }
    entry.files += 1;
    entry.bytes += size;
    entry.categories[cat].files += 1;
    entry.categories[cat].bytes += size;
  }
  const folders = Array.from(byTop.values()).sort((a, b) => b.bytes - a.bytes);
  return { owner, total, folders };
}

// ── Öffentliche Lese-Pfade (524a A6a: index-only) ────────────────────────────

export async function listFolders(owner: string, parentFolderId: string | null): Promise<CloudFolder[]> {
  // 524a A6a: index-only — der Server hält die Ordner-Liste nicht mehr.
  const local = readRecords<CloudIndexFolderRecord>('folder')
    .filter((r) => (r.parentFolderId ?? null) === (parentFolderId ?? null))
    .map((r) => indexToFolder(r, owner));
  return sortByName(local);
}

export async function listFiles(
  owner: string,
  folderId: string,
  tagFilter?: string,
): Promise<CloudFile[]> {
  // 524a A6a: index-only — der Server hält die Datei-Liste nicht mehr.
  const trimmedTag = (tagFilter ?? '').trim();
  const inFolder = readRecords<CloudIndexFileRecord>('file')
    .filter((r) => r.folderId === folderId && !r.deletedAt);
  const tagMap = readTagMap();
  let mapped = inFolder.map((r) => indexToFile(r, owner, tagMap.get(r.id) ?? []));
  if (trimmedTag) {
    const norm = trimmedTag.toLowerCase();
    mapped = mapped.filter((f) => (f.tags ?? []).some((t) => t.toLowerCase() === norm));
  }
  // Server lieferte ORDER BY created_at DESC — lokal nachbilden.
  return mapped.sort((a, b) => b.created_at - a.created_at);
}

export async function getFolder(owner: string, folderId: string): Promise<CloudFolder | null> {
  // 524a A6a: index-only — der Server hält die Ordner-Metadaten nicht mehr.
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  return rec ? indexToFolder(rec, owner) : null;
}

export async function createFolder(
  signingKey: SigningKey,
  owner: string,
  name: string,
  parentFolderId: string | null,
  // 486a: vorab verschlüsselter Name (geräte-übergreifender Backup-Schlüssel)
  // statt der Per-Gerät-Namens-Verschlüsselung. Nur der Cloud-Abgleich nutzt das.
  encryptedNameOverride?: string,
): Promise<CloudFolder> {
  void signingKey;
  void encryptedNameOverride;
  // A6b (524cs): Ordner sind reine Metadaten — index-only, id client-seitig
  // gemintet, Klartext-Name direkt in den Index (kein Server: POST
  // /user-cloud-folder ist gedroppt). Der Index gleicht P2P zu den Geräten ab.
  const now = Date.now();
  const folder: CloudFolder = {
    id: `cfolder-${crypto.randomUUID()}`,
    owner_device_id: owner,
    parent_folder_id: parentFolderId ?? null,
    name,
    storage_provider: '',
    storage_config: null,
    created_at: now,
    updated_at: now,
  };
  saveAndBroadcastRecord('folder', stampUpdatedAt(folderToIndex(folder)), 'add');
  return folder;
}

export async function renameFolder(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  newName: string,
): Promise<CloudFolder> {
  void signingKey;
  // A6b (524cs): index-only — Klartext-Name direkt patchen, kein Server (PATCH
  // /user-cloud-folder ist gedroppt).
  patchFolderIndex(folderId, { name: newName });
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!rec) throw new Error('folder_not_found');
  return indexToFolder(rec, owner);
}

export async function moveFolder(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  newParentFolderId: string | null,
): Promise<CloudFolder> {
  void signingKey;
  // A6b (524cs): index-only — nur das Eltern-Feld patchen, kein Server (PATCH
  // /user-cloud-folder ist gedroppt).
  // 577d: Der Auslagern-Filter (10.20) lebt nur an Top-Ordnern (wie die
  // Provider-Kette). Wird ein Ordner unter einen Eltern-Ordner verschoben, ist er
  // kein Top-Ordner mehr → seinen eigenen Filter droppen, damit kein verwaister,
  // stiller Eintrag zurückbleibt (der Filter des neuen Top-Vorfahren gilt).
  const becomesSubfolder = (newParentFolderId ?? null) !== null;
  patchFolderIndex(folderId, {
    parentFolderId: newParentFolderId ?? null,
    ...(becomesSubfolder ? { offloadFilter: null } : {}),
  });
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!rec) throw new Error('folder_not_found');
  return indexToFolder(rec, owner);
}

export async function deleteFolder(signingKey: SigningKey, owner: string, folderId: string): Promise<void> {
  void signingKey;
  void owner;
  // A6b (524cs): index-only — Ordner + Nachfahren + deren Dateien lokal entfernen
  // + Lösch-Notizen broadcasten (kein Server: DELETE /user-cloud-folder gedroppt).
  cascadeDeleteFolderLocal(folderId);
}

export interface UploadCandidate {
  position: number;
  provider: string;
  storage_key: string;
  upload_url: string;
  /** 1227c: Bridge-Token für Cross-Device-Upload an einen Aregoland-Desktop
   *  (Tauri-PC-Wolke). Vorhanden genau für `provider === 'aregoland-desktop'`. */
  desktop_bridge_token?: string;
}

export interface UploadUrlResponse {
  file_id: string;
  // Erste Chain-Position — Backwards-Compat mit Phase-1-Clients.
  storage_key: string;
  storage_provider: string;
  upload_url: string;
  // 1224b: alle Chain-Positionen in Reihenfolge. Bei Voll-Fehler des ersten
  // PUTs nimmt der Client den nächsten Kandidaten.
  candidates: UploadCandidate[];
}

/**
 * Eine Datei aus der Wolke auf dem eigenen PC holen — egal von welchem Gerät aus.
 * Liegt der Ordner auf DIESEM Gerät, wird er direkt gelesen; sonst fragt der
 * Geräte-Kanal den PC (`desktop-cloud-relay.ts`). Ist der PC nicht erreichbar,
 * wirft es `DesktopCloudOfflineError` — kein Server-Puffer, der Nutzer versucht
 * es erneut, sobald der PC läuft.
 */
export async function fetchDesktopCloudBlob(
  folderId: string,
  storageKey: string,
  mimeType: string,
  opts?: { size?: number; signal?: AbortSignal },
): Promise<Blob> {
  const local = buildFolderDirectAdapterByProvider(folderId, 'aregoland-desktop');
  if (local) {
    const bytes = await downloadFile(local, storageKey, {
      size: opts?.size,
      signal: opts?.signal,
      rateBytesPerSec: getDownloadRateLimitBytesPerSec(),
    });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer as ArrayBuffer], { type: mimeType });
  }
  return await downloadFromDesktopCloud({ folderId, storageKey, mimeType });
}

/**
 * Datei(en) in der Wolke auf dem eigenen PC löschen — direkt, wenn der Ordner
 * hier liegt, sonst über den Geräte-Kanal.
 */
export async function deleteDesktopCloudKeys(folderId: string, storageKeys: string[]): Promise<void> {
  const local = buildFolderDirectAdapterByProvider(folderId, 'aregoland-desktop');
  if (local) {
    for (const key of storageKeys) await local.delete(key);
    return;
  }
  await deleteInDesktopCloud({ folderId, storageKeys });
}

/**
 * Liegt der Wolke-Ordner dieses Ordners auf DIESEM Gerät? (Also: Desktop-Hülle
 * UND die Geräte-Bindung des Ketten-Eintrags zeigt hierher.) Die Oberfläche
 * unterscheidet damit „die Datei liegt auf einem anderen Gerät" von „das Lesen
 * ist hier gescheitert" — zwei ganz verschiedene Sätze für den Nutzer.
 */
export function isDesktopFolderOnThisDevice(folderId: string): boolean {
  return buildFolderDirectAdapterByProvider(folderId, 'aregoland-desktop') !== null;
}

export async function getUploadUrl(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
): Promise<UploadUrlResponse> {
  // 524a A6b-pre: direkt-fähigen Ordner client-seitig seeden (kein Server-Aufruf).
  // file_id/storage_key/Kette kommen aus dem lokalen Index; der Direkt-Transfer
  // (uploadBlobWithChain mit directCtx) überträgt Gerät→Speicher. Nur wenn kein
  // client-seitiger Weg da ist (onedrive/unkonfiguriert), den Server fragen.
  const seeded = seedFolderUploadLocally(owner, folderId);
  if (seeded) return seeded;
  const timestamp = Date.now();
  const canonical = `cloud-file-upload-url|${owner}|${folderId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, folder_id: folderId,
      mime_type: 'application/octet-stream',
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'getUploadUrl') as UploadUrlResponse;
  return data;
}

export async function commitFile(
  signingKey: SigningKey,
  owner: string,
  args: {
    file_id: string;
    folder_id: string;
    name: string;
    mime_type: string;
    size_bytes: number;
    storage_key: string;
    // 1224b: tatsächlich verwendeter Provider aus der Chain (leer = Server-Fallback).
    storage_provider?: string;
    // 1226b: optionales Lösch-Kennzeichen (ISO-Datum), leer/null = nicht gesetzt.
    deletable_after?: string | null;
    // 486a: vorab verschlüsselter Name (geräte-übergreifender Backup-Schlüssel).
    encrypted_name_override?: string;
    // 851 Stufe 2: Companion-Spiegelbild (Anbieter + Schlüssel), client-seitig — NICHT an den Server.
    preview_storage_key?: string | null;
    preview_provider?: string | null;
  },
): Promise<CloudFile> {
  const storageProvider = args.storage_provider ?? '';
  // 524a A6b-pre: client-seitiger Anbieter → der ganze Schreibweg ist
  // client-seitig, KEIN Server-Commit. Der Server hält die Datei-Zeile nicht;
  // Listen/Download lesen index-first/direkt. onedrive bleibt server-seitig bis A6b.
  // Bewusst `isClientSideProvider`, nicht die Plattform-Frage: die Bytes können
  // über den eigenen PC gelaufen sein, die Datei-Zeile entsteht trotzdem hier.
  if (isClientSideProvider(storageProvider)) {
    const file: CloudFile = {
      id: args.file_id,
      owner_device_id: owner,
      folder_id: args.folder_id,
      name: args.name, // Klartext; Bytes liegen verschlüsselt beim Anbieter
      mime_type: args.mime_type,
      size_bytes: args.size_bytes,
      storage_provider: storageProvider,
      storage_key: args.storage_key,
      created_at: Date.now(),
      external_url: null,
      deletable_after: args.deletable_after ?? null,
      source_space_id: null,
      source_space_file_id: null,
      source_space_name: null,
      received_at: null,
      deleted_at: null,
      retention_mode: null,
      retention_value: null,
      tags: [],
      preview_storage_key: args.preview_storage_key ?? null,
      preview_provider: args.preview_provider ?? null,
    };
    saveAndBroadcastRecord('file', stampUpdatedAt(fileToIndex(file)), 'add');
    return file;
  }
  const timestamp = Date.now();
  const deletableAfter = args.deletable_after ?? '';
  // 486a/851: Name-Override + Companion-Spiegelbild sind client-seitig, nicht an den Server.
  const { encrypted_name_override: _override, preview_storage_key: _pk, preview_provider: _pp, ...wireArgs } = args;
  const encName = _override ?? await encryptCloudName(owner, args.name); // 366e (Name nicht im Canonical)
  const canonical = `cloud-file-commit|${owner}|${args.file_id}|${args.folder_id}|${args.storage_key}|${storageProvider}|${deletableAfter}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, ...wireArgs, name: encName,
      storage_provider: storageProvider,
      deletable_after: deletableAfter || undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'commitFile') as { file: CloudFile };
  const file = await decryptCloudFileName(owner, data.file);
  // 851 Stufe 2: Companion-Spiegelbild ist client-bekannt (der Server kennt es
  // nicht) — vor dem Spiegeln in den Index-Record heben.
  file.preview_storage_key = args.preview_storage_key ?? null;
  file.preview_provider = args.preview_provider ?? null;
  // A3: frische Datei in den Index spiegeln + broadcasten (Klartext-Name aus
  // der entschlüsselten Antwort; Bytes bleiben beim Anbieter).
  saveAndBroadcastRecord('file', stampUpdatedAt(fileToIndex(file)), 'add');
  return file;
}

// ── 548l: Cross-Owner-Empfang — eingehende Patienten-Kopie in die EIGENE Wolke
// des Mitglieds ablegen (Option A, CEO 548l). Die Bytes kommen P2P vom Haus-
// Gerät (cross-owner-delivery.ts), bleiben PWCv1-verschlüsselt (nur der
// Empfänger entschlüsselt sie) und werden hier in einen direkt-fähigen eigenen
// Ordner hochgeladen + als Index-Datei mit Herkunfts-Markern (source_space_*)
// eingetragen. Damit gehört die Kopie wirklich dem Mitglied — sie bleibt auch,
// wenn es das Haus verlässt. Kein Server-Byte, kein Server-Index (eiserne Regel).

/** Erster direkt-fähiger Top-Ordner der eigenen Wolke (Provider-Kette lokal
 *  auflösbar) — Ziel für eine eingehende Cross-Owner-Kopie. `null` = das
 *  Mitglied hat (noch) keine eigene Wolke eingerichtet; der Absender bekommt
 *  dann „noch nicht zustellbar" statt eines stillen Fehlschlags. */
export function findOwnCloudUploadFolder(owner: string): string | null {
  for (const f of readRecords<CloudIndexFolderRecord>('folder')) {
    if (f.parentFolderId) continue; // Provider-Kette hängt am Top-Ordner
    if (seedFolderUploadLocally(owner, f.id)) return f.id;
  }
  return null;
}

/** `true`, wenn das Mitglied eine direkt-beschreibbare eigene Wolke hat — der
 *  Empfänger kann eine Cross-Owner-Kopie annehmen. */
export function hasOwnCloudInbox(owner: string): boolean {
  return findOwnCloudUploadFolder(owner) !== null;
}

export async function storeIncomingCrossOwnerFile(
  owner: string,
  args: {
    name: string;            // Klartext (vom Empfänger entschlüsselt)
    mimeType: string;
    blob: Blob;              // PWCv1-Blob — bleibt verschlüsselt liegen
    sourceSpaceId: string;
    sourceSpaceFileId: string;
    sourceSpaceName: string; // Klartext, Herkunfts-Haus-Name
  },
): Promise<CloudFile | null> {
  const folderId = findOwnCloudUploadFolder(owner);
  if (!folderId) return null;
  const seeded = seedFolderUploadLocally(owner, folderId);
  if (!seeded || !seeded.candidates?.length) return null;
  const result = await uploadBlobWithChain(
    seeded.candidates, args.blob, 'application/octet-stream', { folderId },
  );
  const file: CloudFile = {
    id: seeded.file_id,
    owner_device_id: owner,
    folder_id: folderId,
    name: args.name,
    mime_type: args.mimeType,
    size_bytes: args.blob.size,
    storage_provider: result.provider,
    storage_key: result.storage_key,
    created_at: Date.now(),
    external_url: null,
    deletable_after: null,
    source_space_id: args.sourceSpaceId,
    source_space_file_id: args.sourceSpaceFileId,
    source_space_name: args.sourceSpaceName || null,
    received_at: new Date().toISOString(),
    deleted_at: null,
    retention_mode: null,
    retention_value: null,
    tags: [],
  };
  saveAndBroadcastRecord('file', stampUpdatedAt(fileToIndex(file)), 'add');
  return file;
}

// ── 1226b: Lösch-Kennzeichen pro Datei nachträglich setzen ────────────────
export async function setUserFileDeletableAfter(
  _signingKey: SigningKey,
  owner: string,
  fileId: string,
  deletableAfter: string | null,
): Promise<CloudFile> {
  // 524a A6b-pre: Lösch-Kennzeichen ist reine Metadaten — index-only.
  patchFileIndex(fileId, { deletableAfter: deletableAfter ?? null });
  const rec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  return indexToFile(rec, owner, readTagMap().get(fileId) ?? []);
}

// ── 1253: Tags pro Datei (Card 10.18) ──────────────────────────────────
// Server-Schicht aus 1253a kennt nur Add/Remove pro Tag — siehe
// `POST /user-cloud-file/:id/tag` und `DELETE /user-cloud-file/:id/tag/:tag`.
// Die UI macht eine kurze Sequenz von Aufrufen (siehe `setFileTags` unten).

export async function addFileTag(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  tag: string,
): Promise<string[]> {
  const trimmed = tag.trim();
  if (!trimmed) throw new Error('addFileTag: empty tag');
  // 524a A6a: kein Server-POST mehr — Tag-Record lokal anlegen + broadcasten
  // (id = `${fileId}:${tag}`). Die neue Voll-Liste kommt aus dem lokalen Index.
  saveAndBroadcastRecord(
    'fileTag',
    stampUpdatedAt({ id: `${fileId}:${trimmed}`, updatedAt: '', fileId, tag: trimmed }),
    'add',
  );
  return tagsForFile(fileId);
}

export async function removeFileTag(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  tag: string,
): Promise<string[]> {
  const trimmed = tag.trim();
  if (!trimmed) throw new Error('removeFileTag: empty tag');
  // 524a A6a: kein Server-DELETE mehr — Tag-Record lokal entfernen + Lösch-Notiz
  // broadcasten. Die neue Voll-Liste kommt aus dem lokalen Index.
  removeAndBroadcastRecord('fileTag', `${fileId}:${trimmed}`);
  return tagsForFile(fileId);
}

// Diff-basierter Wrapper für das Bearbeiten-Sheet. Vergleicht Alt- und
// Neu-Liste (Trim + case-insensitiver Vergleich), löscht entfernte Tags
// zuerst und legt neue dann an. Liefert die Server-Liste vom letzten
// erfolgreichen Aufruf zurück, oder die neue Soll-Liste wenn es nichts
// zu tun gab.
export async function setFileTags(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  oldTags: ReadonlyArray<string>,
  newTags: ReadonlyArray<string>,
): Promise<string[]> {
  const norm = (s: string) => s.trim().toLowerCase();
  const oldLower = new Map<string, string>();
  for (const t of oldTags) oldLower.set(norm(t), t.trim());
  const newLower = new Map<string, string>();
  for (const t of newTags) newLower.set(norm(t), t.trim());

  const toRemove: string[] = [];
  for (const [key, original] of oldLower) {
    if (!newLower.has(key)) toRemove.push(original);
  }
  const toAdd: string[] = [];
  for (const [key, original] of newLower) {
    if (!oldLower.has(key)) toAdd.push(original);
  }

  let latest: string[] = [...oldTags];
  for (const tag of toRemove) {
    latest = await removeFileTag(signingKey, owner, fileId, tag);
  }
  for (const tag of toAdd) {
    latest = await addFileTag(signingKey, owner, fileId, tag);
  }
  return latest;
}

// 1226b/548f: Die Cross-Owner-Lösch-Anfrage (Patient → Haus) lief früher über den
// Server-Endpunkt /user-cloud-file/:id/delete-request. Mit A6b (524cs) ist der weg.
// Sie ist jetzt ein Haus-Index-Record und lebt in `space-cloud-api.ts`
// (`createSpaceCloudFileDeleteRequest`) — der Antrag wandert P2P über die Haus-Sync
// an die Absender-Haus-Admins, kein Server.

// ── 1226b: Patient holt seinen eigenen Private-Key für Decrypt — Helper liegt
// bei der Identity-Schicht. Hier nur ein dünner Lookup-Helper für den Sender
// (Haus-Admin), der den Public-Key des Adressaten braucht.
//
// 374-A: Die Schlüssel-Quelle wandert vom Server-Verzeichnis
// (`/directory/public-key`, entfällt) auf den lokal aus dem id-Handshake
// gelernten Identitäts-Schlüssel (rein P2P). Verwalter und Mitglied sind im
// selben Haus — ihr P-256-Schlüssel wird beim gleichzeitigen Online-Sein
// gelernt. Ist er noch nicht gelernt (nie zusammen online gewesen), wirft der
// Lookup `cross_owner_recipient_key_not_learned`; der Aufrufer hält die
// Freigabe zurück, bis das Mitglied einmal online war.
export async function lookupRecipientPublicKey(
  deviceId: string,
): Promise<{ public_key_jwk: JsonWebKey; display_name: string }> {
  const { getLearnedIdentityKey, getLearnedIdentityName } = await import(
    '@/app/lib/learned-identity-keys'
  );
  const jwk = getLearnedIdentityKey(deviceId);
  if (!jwk) {
    throw new Error('cross_owner_recipient_key_not_learned');
  }
  return { public_key_jwk: jwk, display_name: getLearnedIdentityName(deviceId) || '' };
}

// ── 1224b: Provider-Chain pro Top-Ordner ───────────────────────────────────

export interface FolderProviderEntry {
  position: number;
  provider: string;
  config: Record<string, unknown>;
}

export interface FolderProviderChainResponse {
  folder_id: string;
  providers: FolderProviderEntry[];
  accepted_providers: string[];
  known_providers: string[];
  default_provider: string;
}

// A6b (524cs): die Provider-Kette lebt vollständig client-seitig im lokalen
// Wolke-Index (providerAccountRef-Records, P2P-gesynct). Der frühere Server-
// Endpoint /user-cloud-folder/:id/providers ist mit A6b gedroppt. Direkt-fähige
// Anbieter (S3-Stil / WebDAV / Google-Drive-PKCE); sftp ist raus (524bz),
// onedrive ohne Direkt-Weg vertagt (kein MS-Konto).
const ACCEPTED_FOLDER_PROVIDERS = ['custom-s3', 'webdav', 'google-drive'];

/**
 * Anbieter, die dieses Gerät zur Auswahl stellen darf. „Eigener PC"
 * (`aregoland-desktop`) kommt NUR in der Desktop-Hülle dazu: dort liegt der
 * Wolke-Ordner, und nur dort lässt er sich überhaupt wählen. Der fertige
 * Ketten-Eintrag reist danach zu den anderen eigenen Geräten (sie sehen den
 * Ordner, kommen aber über die Cross-Device-Brücke an die Bytes).
 */
function acceptedFolderProviders(): string[] {
  return isDesktopShell() ? [...ACCEPTED_FOLDER_PROVIDERS, 'aregoland-desktop'] : [...ACCEPTED_FOLDER_PROVIDERS];
}

export async function getFolderProviderChain(
  owner: string,
  folderId: string,
): Promise<FolderProviderChainResponse> {
  void owner;
  const prefix = `${folderId}:`;
  const providers = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')
    .filter((r) => r.id.startsWith(prefix))
    .map((r) => ({
      position: Number(r.id.slice(prefix.length)),
      provider: r.provider,
      config: { ...(r.config || {}) },
    }))
    .filter((p) => Number.isFinite(p.position))
    .sort((a, b) => a.position - b.position);
  return {
    folder_id: folderId,
    providers,
    accepted_providers: acceptedFolderProviders(),
    known_providers: acceptedFolderProviders(),
    default_provider: '',
  };
}

// Non-Secret-Felder einer Provider-Config (Spiegel der Server-Maskierung, jetzt
// client-seitig): alle Secret-Felder raus, der Rest wandert in den P2P-Index.
function stripFolderProviderSecretFields(
  provider: string,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const fields = FOLDER_PROVIDER_SECRET_FIELDS[provider];
  if (!fields) return { ...config };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (!fields.includes(k)) out[k] = v;
  }
  return out;
}

/**
 * Bindet einen „eigener PC"-Ketten-Eintrag an genau den PC, auf dem er
 * eingerichtet wurde (Regel: `resolveDesktopSlotBinding`). Die im Ordner bereits
 * hinterlegte Bindung wird über ALLE Positionen gesucht, damit sie ein
 * Umsortieren übersteht.
 */
function withDesktopSlotBinding(
  provider: string,
  config: Record<string, unknown>,
  folderId: string,
): Record<string, unknown> {
  if (provider !== 'aregoland-desktop') return config;
  const prefix = `${folderId}:`;
  let existing: string | null = null;
  for (const r of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
    if (!r.id.startsWith(prefix) || r.provider !== 'aregoland-desktop') continue;
    existing = desktopSlotDeviceId(r.config as Record<string, unknown> | undefined);
    if (existing) break;
  }
  const bound = resolveDesktopSlotBinding({
    incoming: desktopSlotDeviceId(config),
    existing,
    myDeviceId: ownDeviceId(),
    isDesktopShell: isDesktopShell(),
  });
  return bound ? { ...config, [DESKTOP_SLOT_DEVICE_FIELD]: bound } : config;
}

export async function setFolderProviderChain(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  providers: Array<{ provider: string; config?: Record<string, unknown> }>,
): Promise<FolderProviderChainResponse> {
  void signingKey;
  void owner;
  // 590b: Anbieter, die VOR diesem Schreibvorgang schon in der Kette dieses
  // Ordners standen — damit wir den Verwalter-Hinweis nur bei einem ECHT neu
  // hinzugekommenen Anbieter feuern (nicht bei jedem Umsortieren/Editieren).
  const chainPrefix = `${folderId}:`;
  const providersBefore = new Set(
    readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')
      .filter((r) => r.id.startsWith(chainPrefix))
      .map((r) => r.provider),
  );
  // A6b (524cs): die Provider-Kette wird rein client-seitig geschrieben — KEIN
  // Server-Posting mehr (der frühere PUT /user-cloud-folder/:id/providers ist
  // gedroppt, die Geheimnisse kennt der Server nicht mehr). Positionen aus dem
  // Eingabe-Array-Index (der Editor baut `providers` positionsweise). Non-Secret-
  // Config in den P2P-Index (providerAccountRef), Secrets getrennt in den lokalen
  // Secret-Sync — BEIDES nur P2P zwischen den eigenen Geräten, NIE zum Server.
  const result: FolderProviderChainResponse = {
    folder_id: folderId,
    providers: providers.map((p, i) => ({
      position: i,
      provider: p.provider,
      config: withDesktopSlotBinding(
        p.provider,
        stripFolderProviderSecretFields(p.provider, p.config || {}),
        folderId,
      ),
    })),
    accepted_providers: acceptedFolderProviders(),
    known_providers: acceptedFolderProviders(),
    default_provider: '',
  };
  const prefix = `${folderId}:`;
  const keep = new Set<string>();
  for (const p of result.providers) {
    const id = `${folderId}:${p.position}`;
    keep.add(id);
    saveAndBroadcastRecord('providerAccountRef', stampUpdatedAt({
      id,
      updatedAt: '',
      provider: p.provider,
      config: p.config,
    }));
  }
  for (const r of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
    if (r.id.startsWith(prefix) && !keep.has(r.id)) removeAndBroadcastRecord('providerAccountRef', r.id);
  }
  // SECRET-Felder positionsweise aus dem EINGABE-Klartext lokal halten + P2P syncen.
  for (let i = 0; i < providers.length; i++) {
    setFolderProviderSecret(folderId, i, providers[i].provider, providers[i].config || {});
  }
  // `secretKeep` enthält nur Positionen, deren gespeichertes Geheimnis zum AKTUELLEN
  // Provider passt. Wird eine Position umsortiert / durch einen anderen Provider
  // ersetzt UND kein neues Secret eingegeben, fällt das alte (jetzt fehlplatzierte)
  // Geheimnis weg (sicheres „fehlt" statt „falsch"). Leeres Editor-Feld bei gleichem
  // Provider = behalten (die id steht dann in secretKeep).
  const chainProviderAt = new Map(result.providers.map((p) => [folderProviderSecretId(folderId, p.position), p.provider]));
  const secretKeep = new Set<string>();
  for (const r of readFolderProviderSecrets()) {
    if (chainProviderAt.get(r.id) === r.provider) secretKeep.add(r.id);
  }
  pruneFolderProviderSecrets(folderId, secretKeep);
  // 590b: Bindet ein Kind unter FSK 16 hier eine eigene externe Cloud direkt an
  // einen Ordner (zweiter Anbinde-Pfad neben dem Wallet, deckt custom-s3/webdav/
  // google-drive inline), bekommt der Verwalter eine reine Info darüber — aber nur
  // für einen Anbieter, der vorher nicht in der Kette stand (kein Hinweis beim
  // bloßen Umsortieren/Editieren). Gegated; bei Erwachsenen/FSK 16+ no-op. Der
  // Dedup im Verwalter-Log fängt Doppel-Meldungen über mehrere Ordner ab.
  for (const provider of new Set(result.providers.map((p) => p.provider))) {
    if (!providersBefore.has(provider)) notifyGuardiansIfChildCloudService(provider, provider);
  }
  return result;
}

// ── 1224d: Verbindungs-Test pro Provider ──────────────────────────────────
//
// Aufrufer schickt provider + config; Server baut ad-hoc einen Adapter und
// versucht `testConnection`. Antwort: `{ ok, detail? }`. Bei akzeptierten
// Provider-Tests gibt der Endpoint immer 200 zurück (auch wenn die
// Verbindung nicht klappt — der eigentliche Fehler steht in `detail`).
export async function testCloudProviderConnection(
  signingKey: SigningKey,
  owner: string,
  provider: string,
  config: Record<string, unknown>,
): Promise<{ ok: boolean; detail?: string }> {
  void signingKey;
  void owner;
  // A6b (524cs): Verbindungstest läuft client-seitig DIREKT gegen den Speicher
  // (kein Server-Proxy mehr — der ist gedroppt). Kleiner Schreib-/Lösch-Round-
  // Trip mit dem Eigenbau-Adapter; die Zugangsdaten verlassen das Gerät nicht.
  const adapter = resolveStorageAdapter(provider, config);
  if (!adapter) {
    return { ok: false, detail: 'provider_not_directly_testable' };
  }
  const testKey = `aregoland-conntest/${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    await adapter.putWhole(testKey, new Uint8Array([1]), 'application/octet-stream');
    await adapter.delete(testKey);
    return { ok: true };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

// ── 1224b: Upload mit Provider-Chain-Fallback ──────────────────────────────
//
// Iteriert über die Kandidaten in Reihenfolge. Bei HTTP 507 (Insufficient
// Storage), 413 (Payload Too Large) oder bestimmten Provider-spezifischen
// Quota-Fehlern springt der Client auf den nächsten Kandidaten. Andere
// Fehler werden direkt weitergereicht (Netzwerk-/Auth-Probleme heilen sich
// nicht durch Provider-Wechsel).
//
// Rückgabe: der Provider, in den die Datei tatsächlich geschrieben wurde.
function isProviderFullStatus(status: number): boolean {
  // 507 Insufficient Storage (WebDAV/S3-Provider).
  // 413 Payload Too Large kann ein Quota-Hinweis sein, je nach Provider.
  return status === 507 || status === 413;
}

// ── 524ay: Direkt-Transfer-Adapter aus dem CLIENT-State auflösen ────────────
//
// ── 524a A6b-pre: Top-Ordner-Auflösung + client-seitiges Seeding ─────────────
// Bis A6b säte der SERVER file_id/storage_key/Provider-Kette (getUploadUrl) und
// hielt die Datei-/Versions-Zeilen. A6b-pre macht den Client für DIREKT-fähige
// Anbieter (S3/WebDAV/Google) selbst-tragend: IDs + storage_key lokal gemintet
// (gleiche Muster wie der Server), Kandidaten-Kette aus dem lokalen
// providerAccountRef-Index, Metadaten index-only. Der Server-Weg bleibt nur für
// NICHT-direkte Anbieter (onedrive) bis A6b/524ak. Non-breaking, solange der
// Server lebt: direkt → client, onedrive → server (CEO-Hartgrenze 524ah).

// Zufalls-ID im Server-Namensraum (nach A6b prüft kein Server das Format mehr).
function mintLocalFileId(): string { return `cfile-${crypto.randomUUID()}`; }
function mintLocalVersionId(): string { return `cfilever-${crypto.randomUUID()}`; }
function userCloudStorageKey(owner: string, fileId: string): string {
  return `user-cloud/${owner}/${fileId}`;
}
function userCloudVersionStorageKey(owner: string, fileId: string, versionId: string): string {
  return `user-cloud/${owner}/${fileId}/v-${versionId}`;
}

// Provider-Kette/Geheimnisse liegen am TOP-Ordner (der Server löst die Kette über
// die Eltern-Hierarchie auf). Client-seitig denselben Weg über den lokalen
// Ordner-Index gehen, damit auch Uploads in Unterordner direkt-seedbar sind.
//
// 1257x: exportiert, damit der Smoke-Test die ECHTE Funktion fahren kann statt
// einer Kopie im Testfile. Kein Aufrufer ausserhalb dieses Moduls.
export function topFolderIdLocal(folderId: string): string {
  const first = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!first) return folderId;
  let current: CloudIndexFolderRecord = first;
  const seen = new Set<string>();
  while (current.parentFolderId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = readRecord<CloudIndexFolderRecord>('folder', current.parentFolderId);
    if (!parent) break;
    current = parent;
  }
  return current.id;
}

// Baut für (folderId, position, provider) einen Eigenbau-StorageAdapter aus dem
// client-seitig gehaltenen Provider-Config (providerAccountRef-Index, gespiegelt
// aus dem MASKIERTEN Server-Response — endpoint/bucket/accessKey/url/username)
// plus den NUR lokal/P2P gehaltenen Geheimnissen (cloud-folder-secret-sync:
// secretKey/password — NIE am Server). Erst am übergebenen Ordner, dann am
// Top-Ordner suchen (die Kette wird auf dem Top-Ordner konfiguriert und vererbt
// sich auf die Unterordner). Fehlt etwas (sftp/onedrive, Config/Geheimnis fehlt),
// kommt null → der Aufrufer fällt graceful auf den Server-Proxy zurück (bis
// A6b/524ak den Proxy löscht). Kein Server-Kontakt für die Geheimnisse.
function buildFolderDirectAdapter(folderId: string, position: number, provider: string): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  const topId = topFolderIdLocal(folderId);
  const ids = topId === folderId ? [folderId] : [folderId, topId];
  for (const fid of ids) {
    const ref = readRecord<CloudIndexProviderAccountRecord>('providerAccountRef', `${fid}:${position}`);
    if (!ref) continue;
    // Die Position muss WIRKLICH diesen Anbieter führen. Ohne die Prüfung baute
    // ein Aufrufer, der die Position nur schätzt (Versions-Upload nimmt 0), einen
    // Adapter aus der Config einer FREMDEN Position — bei config-freien Anbietern
    // („eigener PC") fällt das nicht einmal auf, und die Bytes landen woanders,
    // als die Datei-Zeile behauptet.
    if (ref.provider !== provider) continue;
    const baseConfig = (ref.config && typeof ref.config === 'object') ? (ref.config as Record<string, unknown>) : {};
    // 548g: Verweist die Position auf ein zentrales Wallet-Konto (`account_id`),
    // wird die Adapter-Config aus dem Konto hydratisiert — non-secret Config aus
    // dem providerAccountRef-Index, Geheimnis aus dem Wallet-Konten-Store. Sonst
    // (Inline-Cred, Bestand) zählt die Config + das Positions-Geheimnis direkt.
    const accountId = typeof baseConfig.account_id === 'string' ? baseConfig.account_id : null;
    let resolveProvider = provider;
    let resolveConfig: Record<string, unknown>;
    if (accountId) {
      const acc = readRecord<CloudIndexProviderAccountRecord>('providerAccountRef', accountId);
      if (!acc) continue;
      // Auch das zugewiesene Wallet-Konto muss denselben Anbieter führen — sonst
      // käme z.B. ein S3-Adapter für einen Kandidaten heraus, der „eigener PC" heißt.
      if (acc.provider && acc.provider !== provider) continue;
      resolveProvider = acc.provider || provider;
      resolveConfig = { ...(acc.config || {}), ...(getWalletAccountSecret(accountId) ?? {}) };
    } else {
      resolveConfig = { ...baseConfig, ...(getFolderProviderSecret(fid, position) ?? {}) };
    }
    // „Eigener PC": nur der gebundene PC hat den Ordner. Auf jedem anderen Gerät
    // (zweiter eigener PC, Handy) gibt es hier keinen Adapter — die Bytes liegen
    // woanders, der Weg dorthin ist die Cross-Device-Brücke.
    if (resolveProvider === 'aregoland-desktop' && !isDesktopSlotForDevice(resolveConfig, ownDeviceId())) continue;
    try {
      const adapter = resolveStorageAdapter(resolveProvider, resolveConfig);
      if (adapter) return adapter;
    } catch {
      // z.B. unvollständige S3-Config (Geheimnis noch nicht synct) → nächster Weg.
    }
  }
  return null;
}

// Der Download kennt nur den Provider (aus der Datei-Zeile), nicht die Position
// in der Kette. Über alle providerAccountRef-Positionen des Ordners (und des
// Top-Ordners) die erste passende Provider-Position nehmen, deren Adapter sich
// auflösen lässt.
function buildFolderDirectAdapterByProvider(folderId: string, provider: string): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  const topId = topFolderIdLocal(folderId);
  const ids = topId === folderId ? [folderId] : [folderId, topId];
  for (const fid of ids) {
    const prefix = `${fid}:`;
    for (const r of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
      if (!r.id.startsWith(prefix) || r.provider !== provider) continue;
      const position = Number(r.id.slice(prefix.length));
      if (!Number.isFinite(position)) continue;
      const adapter = buildFolderDirectAdapter(fid, position, provider);
      if (adapter) return adapter;
    }
  }
  return null;
}

// Upload-Kandidaten LOKAL aus dem providerAccountRef-Index des Top-Ordners bauen
// — nur direkt-fähige Positionen mit auflösbarem Adapter. Liefert null, wenn der
// Ordner keinen client-seitigen Weg hat (onedrive/unkonfiguriert/Geheimnis fehlt)
// → der Aufrufer nimmt den Server-Weg, bis A6b den Proxy löscht.
// 1257x: exportiert, damit der Smoke-Test die ECHTE Funktion fahren kann statt
// einer Kopie im Testfile. Kein Aufrufer ausserhalb dieses Moduls.
export function seedFolderUploadLocally(owner: string, folderId: string): UploadUrlResponse | null {
  const topId = topFolderIdLocal(folderId);
  const prefix = `${topId}:`;
  const usable = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')
    .filter((r) => r.id.startsWith(prefix))
    .map((r) => ({ position: Number(r.id.slice(prefix.length)), provider: r.provider }))
    // Brauchbar ist eine Position, wenn dieses Gerät sie selbst bedienen kann —
    // ODER wenn sie „eigener PC" ist: dorthin kommen auch Handy und Browser, über
    // den Kanal der eigenen Geräte (`desktop-cloud-relay.ts`). Ist der PC gerade
    // aus, scheitert erst der Versuch, ehrlich und ohne Server-Puffer.
    .filter((r) => Number.isFinite(r.position) && (
      (isDirectTransferSupported(r.provider) && buildFolderDirectAdapter(topId, r.position, r.provider) !== null)
      || r.provider === 'aregoland-desktop'
    ))
    .sort((a, b) => a.position - b.position);
  if (!usable.length) return null;
  const fileId = mintLocalFileId();
  const storageKey = userCloudStorageKey(owner, fileId);
  const candidates: UploadCandidate[] = usable.map((r) => ({
    position: r.position, provider: r.provider, storage_key: storageKey, upload_url: '',
  }));
  return { file_id: fileId, storage_key: storageKey, storage_provider: candidates[0].provider, upload_url: '', candidates };
}

// Versions-Upload analog seeden (mintet version_id + Versions-storage_key). Nur
// wenn die Ziel-Datei direkt-seedbar ist (ihr Anbieter ist direkt-fähig und ein
// Adapter auflösbar). Sonst null → Server-Weg.
function seedFileVersionUploadLocally(owner: string, fileId: string): VersionUploadUrlResponse | null {
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!fileRec) return null;
  // „Eigener PC" geht auch von einem Gerät ohne eigenen Adapter — über den
  // Geräte-Kanal. Für alle anderen Anbieter muss dieses Gerät selbst herankommen.
  if (fileRec.storageProvider !== 'aregoland-desktop') {
    if (!isDirectTransferSupported(fileRec.storageProvider)) return null;
    if (buildFolderDirectAdapterByProvider(fileRec.folderId, fileRec.storageProvider) === null) return null;
  }
  const versionId = mintLocalVersionId();
  const storageKey = userCloudVersionStorageKey(owner, fileId, versionId);
  const candidate: UploadCandidate = {
    position: 0, provider: fileRec.storageProvider, storage_key: storageKey, upload_url: '',
  };
  return {
    file_id: fileId, version_id: versionId, storage_key: storageKey,
    storage_provider: fileRec.storageProvider, upload_url: '', candidates: [candidate],
  };
}

export async function uploadBlobWithChain(
  candidates: UploadCandidate[],
  blob: Blob,
  contentType: string,
  // 524ay: Ordner-Kontext für den Direkt-Transfer. Vorhanden → der Client
  // versucht pro Kandidat zuerst die Direkt-Übertragung (kein Server-Byte-Proxy).
  // Für „eigener PC" ist er zusätzlich die Adresse für den Geräte-Kanal, wenn
  // dieses Gerät den Ordner nicht selbst hält.
  directCtx?: { folderId: string },
): Promise<{ provider: string; storage_key: string }> {
  if (!candidates.length) throw new Error('upload chain leer');
  let lastErr: unknown = null;
  for (const candidate of candidates) {
    // 524ay: Direkt-Übertragung Gerät→Speicher, wenn der Anbieter direkt-fähig
    // ist und der Client Config+Geheimnis hat. Bei Provider-voll geht es zum
    // nächsten Kandidaten (der Server-PUT zum selben vollen Provider wäre auch
    // voll); bei anderen Fehlern fällt es auf den Server-Weg DIESES Kandidaten.
    if (directCtx) {
      // Position zuerst; findet sie den Anbieter nicht (der Versions-Upload
      // schätzt sie auf 0), über den Anbieter suchen.
      const adapter = buildFolderDirectAdapter(directCtx.folderId, candidate.position, candidate.provider)
        ?? buildFolderDirectAdapterByProvider(directCtx.folderId, candidate.provider);
      if (adapter) {
        try {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          await uploadFile(adapter, candidate.storage_key, bytes, {
            contentType,
            rateBytesPerSec: getUploadRateLimitBytesPerSec(),
            transferId: candidate.storage_key,
          });
          return { provider: candidate.provider, storage_key: candidate.storage_key };
        } catch (err) {
          if (err instanceof StorageAdapterError && isProviderFullStatus(err.status ?? 0)) {
            console.warn(`[Cloud-524ay] Direkt-Provider ${candidate.provider} voll (HTTP ${err.status}) — nächster Kandidat`);
            lastErr = err;
            continue;
          }
          console.warn(`[Cloud-524ay] Direkt-Upload ${candidate.provider} fehlgeschlagen, Server-Fallback:`, err);
          lastErr = err;
          // Fall-through auf den heutigen Server-/Bridge-Weg dieses Kandidaten.
        }
      }
    }
    // Wolke auf dem eigenen PC, aber dieses Gerät hält den Ordner nicht (oben kam
    // kein Adapter): den PC über den Geräte-Kanal bitten, die Bytes zu schreiben.
    // Kein Server im Byte-Pfad, keine Erlaubnis von außen — der PC entscheidet
    // selbst, ob der Ordner bei ihm liegt.
    if (directCtx && candidate.provider === 'aregoland-desktop') {
      try {
        const done = await uploadToDesktopCloud({
          folderId: directCtx.folderId,
          storageKey: candidate.storage_key,
          blob,
          contentType,
        });
        return { provider: candidate.provider, storage_key: done.storage_key };
      } catch (relayErr) {
        // PC nicht erreichbar → KEIN Server-Puffer (373). Der Aufrufer zeigt
        // „PC offline", der Nutzer wiederholt selbst.
        lastErr = relayErr;
        continue;
      }
    }
    try {
      // 524a A6b-pre: rein client-geseedeter Kandidat (kein Server-URL). Der
      // Direkt-Weg oben ist der einzige; scheitert er, gibt es hier nichts zu
      // versuchen — kein `fetch('')` gegen die eigene Origin (irreführender
      // Fehler). Zum nächsten Kandidaten; lastErr (echter Direkt-Fehler) bleibt.
      if (!candidate.upload_url) {
        lastErr = lastErr ?? new Error(`direct_only_no_server_url:${candidate.provider}`);
        continue;
      }
      const res = await fetch(candidate.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: blob,
      });
      if (res.ok) {
        return { provider: candidate.provider, storage_key: candidate.storage_key };
      }
      if (isProviderFullStatus(res.status)) {
        console.warn(`[Cloud-1224b] Provider ${candidate.provider} voll (HTTP ${res.status}) — nächster Kandidat`);
        lastErr = new Error(`provider_full:${candidate.provider}:${res.status}`);
        continue;
      }
      // Anderes Problem — abbrechen, nicht weiterprobieren.
      const text = await res.text().catch(() => '');
      throw new Error(`upload PUT failed (${candidate.provider}): status ${res.status} ${text.slice(0, 200)}`);
    } catch (err) {
      // Netzwerk-Fehler / sonstige Throws: erste Position fail → nächster Versuch
      // wäre potentiell ein anderer Endpoint, also vorsichtig fortsetzen.
      lastErr = err;
      console.warn(`[Cloud-1224b] Provider ${candidate.provider} Fehler:`, err);
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('upload failed across all chain candidates');
}

/**
 * Datei-Roundtrip-Helfer für Server-URLs. Der frühere `tauri-bridge:<key>`-Zweig
 * ist raus: den Marker mintete allein der Server, sein Aussteller fiel mit A6b —
 * die PC-Wolke läuft jetzt über den Eigenbau-Adapter (auf dem PC) bzw. den
 * Geräte-Kanal (`desktop-cloud-relay.ts`, von jedem anderen eigenen Gerät).
 */
export async function fetchCloudBlob(url: string, mimeType: string): Promise<Blob> {
  void mimeType; // fetch-Antworten tragen ihren Content-Type selbst
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`download_get_${res.status}`);
  }
  return await res.blob();
}

export interface DownloadDescriptor {
  url: string;
}

export async function getDownloadDescriptor(owner: string, fileId: string): Promise<DownloadDescriptor> {
  const url = `${BASE}/user-cloud-file/download-url?file_id=${encodeURIComponent(fileId)}`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'getDownloadUrl') as { download_url: string };
  return { url: data.download_url };
}

/** Backwards-Compat-Wrapper für Aufrufer, die nur den nackten URL brauchen
 *  (Lesezeichen-Pfad, ältere Tests). Neue Cross-Device-Aufrufer verwenden
 *  `getDownloadDescriptor` und reichen den Bridge-Token weiter. */
export async function getDownloadUrl(owner: string, fileId: string): Promise<string> {
  const descr = await getDownloadDescriptor(owner, fileId);
  return descr.url;
}

/**
 * 524ay: Direkt-Download Gerät←Speicher (kein Server-Byte-Proxy), wenn der
 * Anbieter direkt-fähig ist und der Client Config+Geheimnis hat. Liefert den
 * verschlüsselten Blob oder `null`, wenn kein Direkt-Adapter da ist ODER die
 * Direkt-Übertragung scheitert — der Aufrufer nimmt dann den Server-Weg
 * (getDownloadDescriptor + fetchCloudBlob).
 *
 * 548l: Cross-Owner-Kopien (source_space_id) liegen seit Option A in der EIGENEN
 * Wolke des Mitglieds (storeIncomingCrossOwnerFile), nicht mehr in der Haus-
 * Wolke — der Direkt-Weg gilt also auch für sie (eigener Provider, eigene
 * Geheimnisse lokal). Entschlüsselt wird danach mit dem PWCv1-Empfänger-
 * Schlüssel (decryptFromSender), nicht dem Ordner-Schlüssel.
 */
export async function fetchFolderBlobDirect(
  folderId: string,
  provider: string,
  storageKey: string,
  mimeType: string,
  opts?: { size?: number; signal?: AbortSignal },
): Promise<Blob | null> {
  const adapter = buildFolderDirectAdapterByProvider(folderId, provider);
  if (!adapter) return null;
  try {
    const bytes = await downloadFile(adapter, storageKey, {
      size: opts?.size,
      signal: opts?.signal,
      rateBytesPerSec: getDownloadRateLimitBytesPerSec(),
    });
    // Frische, nicht-geteilte ArrayBuffer-Kopie (Blob akzeptiert keinen
    // Uint8Array<ArrayBufferLike> unter strict lib; eine Kopie ist auf dem
    // Download-Pfad vernachlässigbar).
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer as ArrayBuffer], { type: mimeType });
  } catch (err) {
    console.warn(`[Cloud-524ay] Direkt-Download ${provider} fehlgeschlagen, Server-Fallback:`, err);
    return null;
  }
}

export async function deleteFile(_signingKey: SigningKey, _owner: string, fileId: string): Promise<void> {
  // 524a A6b-pre: Soft-Delete (Papierkorb) ist reine Metadaten — index-only,
  // kein Server. Die Bytes bleiben beim Anbieter, bis purgeFile sie entfernt.
  patchFileIndex(fileId, { deletedAt: new Date().toISOString() });
}

// ── 1242: Papierkorb (Card 10.16) ──────────────────────────────────────────

export async function listTrashFiles(owner: string): Promise<CloudFile[]> {
  // 524a A6b-pre: Papierkorb-Liste index-only — alle Dateien mit deletedAt.
  return readRecords<CloudIndexFileRecord>('file')
    .filter((r) => r.deletedAt)
    .map((r) => indexToFile(r, owner, readTagMap().get(r.id) ?? []));
}

export async function restoreFile(
  _signingKey: SigningKey,
  _owner: string,
  fileId: string,
): Promise<void> {
  // 524a A6b-pre: aus dem Papierkorb zurück = reine Metadaten — index-only.
  patchFileIndex(fileId, { deletedAt: null });
}

export async function purgeFile(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
): Promise<void> {
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  // 524a A6b-pre: direkt-fähiger Anbieter → die Bytes (aktuelle Datei + alle
  // archivierten Versionen) selbst beim Anbieter löschen, dann den Index
  // endgültig räumen. Kein Server-Proxy. onedrive bleibt server-seitig bis A6b.
  if (fileRec && isClientSideProvider(fileRec.storageProvider)) {
    // Ohne Speicher-Geheimnis auf DIESEM Gerät können wir die Bytes nicht
    // löschen — den Index-Verweis dann NICHT entfernen (sonst verwaiste Bytes
    // ohne Referenz). Ehrlicher Fehler; die Datei bleibt im Papierkorb, das
    // Hauptgerät (mit Geheimnis) kann endgültig leeren.
    const adapter = buildFolderDirectAdapterByProvider(fileRec.folderId, fileRec.storageProvider);
    const keysToPurge = [
      fileRec.storageKey,
      ...readRecords<CloudIndexFileVersionRecord>('fileVersion')
        .filter((v) => v.fileId === fileId)
        .map((v) => v.storageKey),
    ];
    if (adapter) {
      // adapter.delete toleriert 404 (= schon weg). Wirft es bei echtem Fehler,
      // propagieren wir — der Index-Record bleibt, ein Retry wiederholt alles.
      for (const key of keysToPurge) await adapter.delete(key);
    } else if (fileRec.storageProvider === 'aregoland-desktop') {
      // Wolke auf dem eigenen PC, dieses Gerät hält den Ordner nicht: den PC über
      // den Geräte-Kanal löschen lassen. Ist er aus, propagiert der Fehler und der
      // Index-Verweis bleibt stehen (keine verwaisten Bytes).
      await deleteDesktopCloudKeys(fileRec.folderId, keysToPurge);
    } else {
      throw new Error('purge_secret_missing');
    }
    purgeFileLocal(fileId);
    return;
  }
  const timestamp = Date.now();
  const canonical = `cloud-file-purge|${fileId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/purge`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'purgeFile');
  // A3: endgültiges Löschen — Datei + Tags + Versionen lokal entfernen.
  purgeFileLocal(fileId);
}

export async function emptyTrash(
  signingKey: SigningKey,
  owner: string,
): Promise<{ purged: number }> {
  // 524a A6b-pre: jede Papierkorb-Datei einzeln endgültig löschen — purgeFile
  // entscheidet je Anbieter direkt (Bytes selbst löschen) vs. Server (onedrive).
  const trashed = readRecords<CloudIndexFileRecord>('file').filter((r) => r.deletedAt);
  let purged = 0;
  for (const f of trashed) {
    try { await purgeFile(signingKey, owner, f.id); purged++; }
    catch (err) { console.warn('[Cloud-524a A6b-pre] emptyTrash purge fehlgeschlagen:', err); }
  }
  return { purged };
}

// ── 1224c: Lesezeichen-Modus (Card 10.1 Modell b) ──────────────────────────

export async function setFolderBookmarkMode(
  _signingKey: SigningKey,
  owner: string,
  folderId: string,
  enabled: boolean,
): Promise<CloudFolder> {
  // 524a A6b-pre: Lesezeichen-Modus ist reine Metadaten — index-only.
  patchFolderIndex(folderId, { bookmarkMode: enabled });
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!rec) throw new Error('folder_not_found');
  return indexToFolder(rec, owner);
}

// ── 577d: Auslagern-Filter pro Ordner (Card 10.20) ─────────────────────────────

/** Liest den Auslagern-Filter eines Ordners (null = lagert nicht aus). */
export function getFolderOffloadFilter(folderId: string): OffloadFilter | null {
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!rec || !rec.offloadFilter) return null;
  const filter = normalizeOffloadFilter(rec.offloadFilter);
  return isOffloadFilterEmpty(filter) ? null : filter;
}

/**
 * Setzt (oder löscht) den Auslagern-Filter eines Ordners. Reine Metadaten —
 * index-only, P2P-synct über den Geräte-Sync, kein Server. Ein leerer Filter
 * schaltet das Auslagern für den Ordner ab (Feld auf null).
 */
export async function setFolderOffloadFilter(
  _signingKey: SigningKey,
  owner: string,
  folderId: string,
  filter: OffloadFilter | null,
): Promise<CloudFolder> {
  const normalized = filter ? normalizeOffloadFilter(filter) : null;
  const store = !normalized || isOffloadFilterEmpty(normalized)
    ? null
    : { kinds: normalized.kinds, extensions: normalized.extensions };
  patchFolderIndex(folderId, { offloadFilter: store });
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!rec) throw new Error('folder_not_found');
  return indexToFolder(rec, owner);
}

/** Top-Ordner mit gesetztem Auslagern-Filter (Filter wird in den Unterbaum vererbt). */
export function listOffloadFolders(owner: string): CloudFolder[] {
  return readRecords<CloudIndexFolderRecord>('folder')
    .filter((r) => !!r.offloadFilter && !isOffloadFilterEmpty(normalizeOffloadFilter(r.offloadFilter)))
    .map((r) => indexToFolder(r, owner));
}

/**
 * Alle auslagerungs-fähigen Dateien: jede nicht-gelöschte, nicht-Lesezeichen-
 * Datei, deren Top-Ordner einen Auslagern-Filter hat, den sie trifft. Der Filter
 * sitzt am Top-Ordner und vererbt sich (wie die Provider-Kette) in den Unterbaum.
 */
export function listOffloadEligibleFiles(owner: string): CloudFile[] {
  const filterByTop = new Map<string, OffloadFilter>();
  for (const f of listOffloadFolders(owner)) {
    const filter = getFolderOffloadFilter(f.id);
    if (filter) filterByTop.set(f.id, filter);
  }
  if (filterByTop.size === 0) return [];
  const tagMap = readTagMap();
  const out: CloudFile[] = [];
  for (const r of readRecords<CloudIndexFileRecord>('file')) {
    if (r.deletedAt || r.externalUrl) continue;
    const top = topFolderIdLocal(r.folderId);
    const filter = filterByTop.get(top);
    if (!filter) continue;
    const file = indexToFile(r, owner, tagMap.get(r.id) ?? []);
    if (fileMatchesOffloadFilter(file, filter)) out.push(file);
  }
  return out;
}

/**
 * Liegt die Datei wirklich sicher beim Anbieter? Existenz-Prüfung über den
 * Direkt-Adapter (HEAD/PROPFIND/Drive-Suche) — KEIN Byte-Download. Grundlage des
 * Bereinigen-Loops (577d). Schritt E hängt darüber die Fingerabdruck-Prüfung.
 *
 * Konservativ: ohne auflösbaren Direkt-Adapter oder ohne `exists`-Fähigkeit gibt
 * es kein verlässliches „ja" → `false`, damit der Bereinigen-Loop in Zweifel
 * NICHTS lokal freigibt (eiserne Regel: lokal erst löschen, wenn sicher in der
 * Wolke).
 */
/**
 * Lässt sich für diese Datei überhaupt feststellen, ob sie beim Anbieter liegt?
 * Anbieter ohne `exists`/`head` (heute „eigener PC", `onedrive`) sind nicht
 * prüfbar — und für die darf der Bereinigen-Loop gar nichts tun: `fileExistsInCloud`
 * müsste raten und sagte immer „nein", also schriebe der Loop die Datei bei JEDEM
 * Lauf neu zum Anbieter und gäbe lokal trotzdem nie etwas frei (der Fingerabdruck
 * fehlt ja weiterhin). Lieber ehrlich überspringen.
 */
export function canVerifyCloudCopy(file: CloudFile): boolean {
  if (file.external_url) return false;
  if (!file.storage_key || !file.storage_provider) return false;
  const adapter = buildFolderDirectAdapterByProvider(file.folder_id, file.storage_provider);
  return !!adapter && typeof adapter.exists === 'function' && typeof adapter.head === 'function';
}

export async function fileExistsInCloud(file: CloudFile, signal?: AbortSignal): Promise<boolean> {
  if (file.external_url) return false; // Lesezeichen hat keine eigenen Bytes
  if (!file.storage_key || !file.storage_provider) return false;
  const adapter = buildFolderDirectAdapterByProvider(file.folder_id, file.storage_provider);
  if (!adapter || typeof adapter.exists !== 'function') return false;
  try {
    return await adapter.exists(file.storage_key, signal);
  } catch {
    return false;
  }
}

/**
 * Schiebt bereits (WCv1-)verschlüsselte Bytes einer bestehenden Wolke-Datei zu
 * ihrem Anbieter — für den „erst hochladen"-Zweig des Bereinigen-Loops (577d),
 * wenn die Datei lokal liegt, aber noch nicht in der Wolke. Nutzt den
 * Direkt-Adapter (Gerät→Speicher, kein Server).
 *
 * Dopplungsfrei (577e): `conditional` lässt den Object-Storage selbst „schon da?"
 * entscheiden (HEAD + bedingtes Schreiben) — laden mehrere Geräte denselben Ordner
 * aus, gewinnt der erste, die anderen überspringen, ohne Koordinations-Server.
 * Wirft, wenn kein Direkt-Weg da ist (der Aufrufer lässt die Datei dann lokal
 * liegen — nichts geht verloren).
 */
export async function pushBytesToCloud(file: CloudFile, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
  if (!file.storage_key || !file.storage_provider) throw new Error('offload_no_storage_key');
  const adapter = buildFolderDirectAdapterByProvider(file.folder_id, file.storage_provider);
  if (!adapter) throw new Error('offload_no_direct_adapter');
  await uploadFile(adapter, file.storage_key, bytes, {
    contentType: file.mime_type || 'application/octet-stream',
    rateBytesPerSec: getUploadRateLimitBytesPerSec(),
    transferId: file.storage_key,
    conditional: true,
    signal,
  });
}

/**
 * Fingerabdruck-Prüfung VOR dem lokalen Löschen (577e, eiserne Regel: „Lokal erst
 * löschen, wenn sicher in der Wolke UND Fingerabdruck geprüft"). Vergleicht den
 * vom Anbieter gemeldeten Fingerabdruck der Cloud-Datei mit dem erwarteten der
 * lokalen Bytes — OHNE die Cloud-Bytes zu ziehen (nur HEAD/Metadaten, sonst wäre
 * es Terabyte-Egress beim Foto-/Video-Auslagern).
 *
 * Mechanik je nachdem, was der Anbieter billig liefert:
 *  - `md5` direkt (Google Drive `md5Checksum`, Nextcloud `OC-Checksum`) → gegen
 *    MD5 der lokalen Bytes;
 *  - sonst `etag` (S3/Ceph): Ein-Teil = MD5, Multipart = MD5-zusammengesetzt-`-n`
 *    → gegen den lokal nachgerechneten S3-ETag (gleiche Teil-Größe wie der Upload).
 *  - zusätzlich muss die Größe passen.
 *
 * KONSERVATIV: fehlt `head`, fehlt der Fingerabdruck oder passt etwas nicht →
 * `false`. Im Zweifel wird NICHT freigegeben (nichts geht verloren).
 */
export async function verifyCloudFingerprint(file: CloudFile, bytes: Uint8Array, signal?: AbortSignal): Promise<boolean> {
  if (file.external_url) return false;
  if (!file.storage_key || !file.storage_provider) return false;
  const adapter = buildFolderDirectAdapterByProvider(file.folder_id, file.storage_provider);
  if (!adapter || typeof adapter.head !== 'function') return false;
  let head;
  try {
    head = await adapter.head(file.storage_key, signal);
  } catch {
    return false;
  }
  if (!head) return false; // nicht (mehr) da
  if (head.size != null && head.size !== bytes.length) return false; // Größe muss stimmen
  if (head.md5) return head.md5.toLowerCase() === md5Hex(bytes);
  if (head.etag) {
    const et = head.etag.replace(/"/g, '').toLowerCase();
    return et === expectedS3ETag(bytes, DEFAULT_CHUNK_SIZE).toLowerCase();
  }
  return false; // kein verlässlicher Fingerabdruck → nicht freigeben
}

export async function createFileBookmark(
  _signingKey: SigningKey,
  owner: string,
  args: { folder_id: string; name: string; mime_type?: string; external_url: string },
): Promise<CloudFile> {
  const mimeType = args.mime_type ?? 'application/octet-stream';
  // Die http/https-Whitelist hier prüfen (366o); danach index-only.
  const externalUrl = args.external_url.trim();
  if (!/^https?:\/\//i.test(externalUrl)) {
    throw new Error('cloud.bookmarkUrlSchemeInvalid');
  }
  // 524a A6b-pre: Lesezeichen-Datei index-only — id lokal minten, Klartext-Name +
  // externe Adresse in den Index (kein Anbieter, keine Bytes). Kein Server.
  const file: CloudFile = {
    id: mintLocalFileId(),
    owner_device_id: owner,
    folder_id: args.folder_id,
    name: args.name,
    mime_type: mimeType,
    size_bytes: 0,
    storage_provider: '',
    storage_key: '',
    created_at: Date.now(),
    external_url: externalUrl,
    deletable_after: null,
    source_space_id: null,
    source_space_file_id: null,
    source_space_name: null,
    received_at: null,
    deleted_at: null,
    retention_mode: null,
    retention_value: null,
    tags: [],
  };
  saveAndBroadcastRecord('file', stampUpdatedAt(fileToIndex(file)), 'add');
  return file;
}

// ── 1226a: Replica-Bookkeeping (Card 10.12) ────────────────────────────────

export interface CloudFileReplica {
  device_id: string;
  status: 'cached' | 'dropped';
  updated_at: string;
  device_name: string | null;
  online: boolean;
}

/** Liste der Geräte mit lokalem Cache der Datei, inkl. Online-Status. */
export async function listFileReplicas(owner: string, fileId: string): Promise<CloudFileReplica[]> {
  // Index-first für die MITGLIEDSCHAFT (welches Gerät hält die Datei) — die füllt
  // sich über die A3-Meldungen (reportFileReplica) und den Geräte-Sync. Der
  // Online-Status ist dagegen Laufzeit-Präsenz und liegt bewusst NICHT im Index
  // (A1). 524a A6a: der Server hält die Replica-Liste nicht mehr — die
  // Mitgliedschaft kommt allein aus dem lokalen Index (A3-Meldungen +
  // Geräte-Sync), `online` bleibt mangels Server-Präsenz-Overlay `false`.
  const local = readRecords<CloudIndexReplicaRecord>('replica').filter((r) => r.fileId === fileId);
  return local.map((r) => ({ ...indexToReplica(r), online: false }));
}

/**
 * Meldet eigenen Cache-Status für eine Datei. 'cached' = Datei liegt jetzt
 * lokal im IndexedDB, 'dropped' = wurde wieder rausgeworfen (Quota / Modus-
 * Wechsel / manuelles Löschen).
 */
export async function reportFileReplica(
  owner: string,
  fileId: string,
  status: 'cached' | 'dropped',
): Promise<void> {
  // 524a A6a: kein Server-POST mehr — eigenen Cache-Status nur lokal in den
  // Index spiegeln + broadcasten. id =
  // `${fileId}:${deviceId}`. `online` bleibt Laufzeit-Präsenz (nicht im Index).
  const deviceId = ownDeviceId();
  if (deviceId) {
    saveAndBroadcastRecord('replica', stampUpdatedAt({
      id: `${fileId}:${deviceId}`,
      updatedAt: '',
      fileId,
      deviceId,
      status,
      // 961: `||`, nicht `??` — ohne gesetzten Namen ist der Wert leer; die
      // Geräte-Liste soll dann auf ihre eigene Beschriftung zurückfallen
      // (`deviceName?.trim() || deviceLabel(...)`) statt eine leere Zeile zu zeigen.
      deviceName: loadIdentity()?.displayName || null,
    }));
  }
}

// ── 1243: Versionierung (Card 10.17) ────────────────────────────────────────

export async function getCloudSettings(owner: string): Promise<CloudSettings> {
  // Index-first: Singleton-Record 'default' aus dem lokalen Settings-Topf.
  const rec = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  if (rec) {
    return {
      default_retention_mode: rec.defaultRetentionMode,
      default_retention_value: rec.defaultRetentionValue,
      upload_rate_limit_bps: rec.uploadRateLimitBps ?? null,
      download_rate_limit_bps: rec.downloadRateLimitBps ?? null,
    };
  }
  // 524a A6a: kein Server-Backfill mehr — ohne lokalen Record gilt der Default
  // „alles behalten". Der Record entsteht beim ersten setCloudSettings.
  return { default_retention_mode: 'all', default_retention_value: null, upload_rate_limit_bps: null, download_rate_limit_bps: null };
}

/**
 * 524z Baustein 2 — die max. Upload-Rate (Bytes/Sekunde) synchron aus dem
 * lokalen Settings-Index lesen. 0 = unbegrenzt. Der Direkt-Transfer-Motor füttert
 * damit den Token-Bucket (transfer-throttle.ts). Kein Server, keine Promise-Kette.
 */
export function getUploadRateLimitBytesPerSec(): number {
  const rec = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  const bps = rec?.uploadRateLimitBps;
  return typeof bps === 'number' && Number.isFinite(bps) && bps > 0 ? bps : 0;
}

/**
 * 579 — die max. Download-Rate (Bytes/Sekunde) synchron aus dem lokalen
 * Settings-Index lesen. 0 = unbegrenzt. Speist den Empfangs-Token-Bucket der
 * Direkt-Übertragung (transfer-throttle.ts). Kein Server, keine Promise-Kette.
 */
export function getDownloadRateLimitBytesPerSec(): number {
  const rec = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  const bps = rec?.downloadRateLimitBps;
  return typeof bps === 'number' && Number.isFinite(bps) && bps > 0 ? bps : 0;
}

/**
 * 489a: Wolke-Statistik des Nutzers — Gesamt-Größe + Datei-Anzahl,
 * aufgeschlüsselt nach Typ (Bilder/Videos/Rest), plus pro Top-Ordner dieselbe
 * Aufschlüsselung. Der Server liefert nur Ordner-IDs (Namen sind verschlüsselt);
 * der Aufrufer reicht die entschlüsselten Namen aus der Ordner-Liste nach.
 */
export async function getCloudStats(owner: string): Promise<CloudStats> {
  // Index-first: ist der lokale Datei-Index gefüllt, rechnen wir die Statistik
  // komplett lokal (= Server-489a-Logik: Kategorie nach MIME, Top-Ordner-
  // Aggregat; Lesezeichen und Papierkorb zählen nicht mit).
  const files = readRecords<CloudIndexFileRecord>('file')
    .filter((r) => !r.deletedAt && !r.externalUrl);
  if (files.length > 0) return computeStatsFromIndex(owner, files);
  // 524a A6a: kein Server-Backfill mehr — leerer Index ⇒ leere Statistik.
  const emptyCats = (): CloudStatsCategories => ({
    image: { files: 0, bytes: 0 },
    video: { files: 0, bytes: 0 },
    other: { files: 0, bytes: 0 },
  });
  return { owner, total: { files: 0, bytes: 0, categories: emptyCats() }, folders: [] };
}

export async function setCloudSettings(
  signingKey: SigningKey,
  owner: string,
  mode: RetentionMode,
  value: number | null,
): Promise<CloudSettings> {
  // 524a A6a: kein Server-PUT mehr — Singleton-Settings-Record nur lokal in den
  // Index spiegeln + broadcasten. Der gesetzte Wert ist sofort der gültige.
  // 524z: bestehende Upload-Drossel beim Speichern der Retention bewahren.
  const prev = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  saveAndBroadcastRecord('settings', stampUpdatedAt({
    id: 'default',
    updatedAt: '',
    defaultRetentionMode: mode,
    defaultRetentionValue: value,
    uploadRateLimitBps: prev?.uploadRateLimitBps ?? null,
    downloadRateLimitBps: prev?.downloadRateLimitBps ?? null,
  }));
  return {
    default_retention_mode: mode,
    default_retention_value: value,
    upload_rate_limit_bps: prev?.uploadRateLimitBps ?? null,
    download_rate_limit_bps: prev?.downloadRateLimitBps ?? null,
  };
}

/**
 * 524z Baustein 2 — die Upload-Drossel setzen (Bytes/Sekunde; 0/null =
 * unbegrenzt). Spiegelt den Singleton-Settings-Record lokal + broadcastet ihn an
 * die eigenen Geräte (kein Server). Die Retention bleibt unangetastet.
 */
export async function setCloudUploadRateLimit(
  _signingKey: SigningKey,
  _owner: string,
  bytesPerSec: number | null,
): Promise<CloudSettings> {
  const prev = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  const normalized = typeof bytesPerSec === 'number' && Number.isFinite(bytesPerSec) && bytesPerSec > 0
    ? Math.floor(bytesPerSec)
    : null;
  const mode: RetentionMode = prev?.defaultRetentionMode ?? 'all';
  const value = prev?.defaultRetentionValue ?? null;
  const downloadBps = prev?.downloadRateLimitBps ?? null;
  saveAndBroadcastRecord('settings', stampUpdatedAt({
    id: 'default',
    updatedAt: '',
    defaultRetentionMode: mode,
    defaultRetentionValue: value,
    uploadRateLimitBps: normalized,
    downloadRateLimitBps: downloadBps,
  }));
  return {
    default_retention_mode: mode,
    default_retention_value: value,
    upload_rate_limit_bps: normalized,
    download_rate_limit_bps: downloadBps,
  };
}

/**
 * 579 — die Download-Drossel setzen (Bytes/Sekunde; 0/null = unbegrenzt).
 * Spiegelt den Singleton-Settings-Record lokal + broadcastet ihn an die eigenen
 * Geräte (kein Server). Retention und Upload-Drossel bleiben unangetastet.
 */
export async function setCloudDownloadRateLimit(
  _signingKey: SigningKey,
  _owner: string,
  bytesPerSec: number | null,
): Promise<CloudSettings> {
  const prev = readRecord<CloudIndexSettingsRecord>('settings', 'default');
  const normalized = typeof bytesPerSec === 'number' && Number.isFinite(bytesPerSec) && bytesPerSec > 0
    ? Math.floor(bytesPerSec)
    : null;
  const mode: RetentionMode = prev?.defaultRetentionMode ?? 'all';
  const value = prev?.defaultRetentionValue ?? null;
  const uploadBps = prev?.uploadRateLimitBps ?? null;
  saveAndBroadcastRecord('settings', stampUpdatedAt({
    id: 'default',
    updatedAt: '',
    defaultRetentionMode: mode,
    defaultRetentionValue: value,
    uploadRateLimitBps: uploadBps,
    downloadRateLimitBps: normalized,
  }));
  return {
    default_retention_mode: mode,
    default_retention_value: value,
    upload_rate_limit_bps: uploadBps,
    download_rate_limit_bps: normalized,
  };
}

export async function getFileVersions(
  owner: string,
  fileId: string,
): Promise<FileVersionsResponse> {
  // Index-first: kennt der lokale Index die Datei, kommen Aktuell-Stand,
  // alte Versionen und Retention aus dem Index (leere Versionsliste = es gibt
  // schlicht keine alten Versionen, kein Backfill-Anlass).
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (fileRec) {
    const tags = (readTagMap().get(fileId) ?? []);
    const current = indexToFile(fileRec, owner, tags);
    const versions = readRecords<CloudIndexFileVersionRecord>('fileVersion')
      .filter((v) => v.fileId === fileId)
      .sort((a, b) => (Date.parse(b.archivedAt) || 0) - (Date.parse(a.archivedAt) || 0))
      .map(indexToVersion);
    return { file_id: fileId, current, versions, retention: retentionForIndex(fileRec) };
  }
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/versions`,
    { headers: { 'x-aregoland-id': owner } },
  );
  const data = await jsonOrThrow(res, 'getFileVersions') as FileVersionsResponse;
  // 366e: der `current`-Eintrag trägt den (verschlüsselten) Datei-Namen.
  const current = await decryptCloudFileName(owner, data.current);
  backfillFile(current);
  for (const v of data.versions ?? []) {
    internalSaveRecord('fileVersion', {
      id: v.id,
      updatedAt: v.archived_at || new Date(0).toISOString(),
      fileId: v.file_id,
      storageProvider: v.storage_provider,
      storageKey: v.storage_key,
      mimeType: v.mime_type,
      sizeBytes: v.size_bytes,
      createdAt: v.created_at,
      archivedAt: v.archived_at,
    });
  }
  return { ...data, current };
}

export async function getFileVersionUploadUrl(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  mimeType: string,
): Promise<VersionUploadUrlResponse> {
  // 524a A6b-pre: direkt-seedbare Datei → version_id + Versions-storage_key lokal
  // minten (kein Server-Aufruf). Sonst Server-Weg (onedrive), bis A6b.
  const seeded = seedFileVersionUploadLocally(owner, fileId);
  if (seeded) return seeded;
  const timestamp = Date.now();
  const canonical = `cloud-file-version-upload-url|${owner}|${fileId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/versions/upload-url`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, mime_type: mimeType, signature, timestamp }),
    },
  );
  return await jsonOrThrow(res, 'getFileVersionUploadUrl') as VersionUploadUrlResponse;
}

export async function commitFileVersion(
  signingKey: SigningKey,
  owner: string,
  args: {
    file_id: string;
    version_id: string;
    storage_key: string;
    mime_type: string;
    size_bytes: number;
    storage_provider?: string;
  },
): Promise<CloudFile> {
  const storageProvider = args.storage_provider ?? '';
  // 524a A6b-pre: direkt-fähiger Anbieter → den bisherigen Aktuell-Stand lokal
  // als alte Version archivieren (Versions-ID lokal minten — der Server tat das
  // bisher) und die Datei auf den neuen Inhalt patchen. Kein Server-Commit.
  if (isClientSideProvider(storageProvider)) {
    const prev = readRecord<CloudIndexFileRecord>('file', args.file_id);
    if (prev) {
      const nowIso = new Date().toISOString();
      saveAndBroadcastRecord('fileVersion', stampUpdatedAt({
        id: mintLocalVersionId(),
        updatedAt: '',
        fileId: args.file_id,
        storageProvider: prev.storageProvider,
        storageKey: prev.storageKey,
        mimeType: prev.mimeType,
        sizeBytes: prev.sizeBytes,
        createdAt: new Date(prev.createdAt || 0).toISOString(),
        archivedAt: nowIso,
      }), 'add');
    }
    patchFileIndex(args.file_id, {
      storageKey: args.storage_key,
      storageProvider,
      mimeType: args.mime_type,
      sizeBytes: args.size_bytes,
    });
    const updated = readRecord<CloudIndexFileRecord>('file', args.file_id);
    return updated
      ? indexToFile(updated, owner, readTagMap().get(args.file_id) ?? [])
      : { ...(prev ? indexToFile(prev, owner, []) : ({} as CloudFile)), storage_key: args.storage_key, storage_provider: storageProvider };
  }
  const timestamp = Date.now();
  const canonical = `cloud-file-version-commit|${owner}|${args.file_id}|${args.version_id}|${args.storage_key}|${storageProvider}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(args.file_id)}/versions/commit`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({
        owner,
        version_id: args.version_id,
        storage_key: args.storage_key,
        mime_type: args.mime_type,
        size_bytes: args.size_bytes,
        storage_provider: storageProvider,
        signature,
        timestamp,
      }),
    },
  );
  const data = await jsonOrThrow(res, 'commitFileVersion') as { file: CloudFile };
  // A3: die AKTUELLE Datei zeigt jetzt auf den neuen Inhalt — Storage-Felder
  // patchen (Name bleibt, Antwort trägt ihn verschlüsselt). Der archivierte
  // Vorgänger bekommt server-seitig eine Versions-ID, die der Client hier nicht
  // kennt; die Versionsliste reicht der A2-Backfill (getFileVersions) nach,
  // solange der Server lebt (bis A6).
  patchFileIndex(args.file_id, {
    storageKey: args.storage_key,
    storageProvider,
    mimeType: args.mime_type,
    sizeBytes: args.size_bytes,
  });
  return data.file;
}

export async function restoreFileVersion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  versionId: string,
): Promise<CloudFile> {
  // 524a A6b-pre: direkt-fähige Datei → lokal wiederherstellen. Der bisherige
  // Aktuell-Stand wird als alte Version archiviert, die gewählte Version wird
  // Aktuell-Stand (und verlässt die Versionsliste). Kein Server-Aufruf.
  const fileRecDirect = readRecord<CloudIndexFileRecord>('file', fileId);
  if (fileRecDirect && isClientSideProvider(fileRecDirect.storageProvider)) {
    const versionRec = readRecord<CloudIndexFileVersionRecord>('fileVersion', versionId);
    if (versionRec) {
      const nowIso = new Date().toISOString();
      saveAndBroadcastRecord('fileVersion', stampUpdatedAt({
        id: mintLocalVersionId(),
        updatedAt: '',
        fileId,
        storageProvider: fileRecDirect.storageProvider,
        storageKey: fileRecDirect.storageKey,
        mimeType: fileRecDirect.mimeType,
        sizeBytes: fileRecDirect.sizeBytes,
        createdAt: new Date(fileRecDirect.createdAt || 0).toISOString(),
        archivedAt: nowIso,
      }), 'add');
      patchFileIndex(fileId, {
        storageKey: versionRec.storageKey,
        storageProvider: versionRec.storageProvider,
        mimeType: versionRec.mimeType,
        sizeBytes: versionRec.sizeBytes,
      });
      removeAndBroadcastRecord('fileVersion', versionId);
    }
    const updated = readRecord<CloudIndexFileRecord>('file', fileId);
    return updated ? indexToFile(updated, owner, readTagMap().get(fileId) ?? []) : indexToFile(fileRecDirect, owner, []);
  }
  const timestamp = Date.now();
  const canonical = `cloud-file-version-restore|${owner}|${fileId}|${versionId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(versionId)}/restore`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, signature, timestamp }),
    },
  );
  const data = await jsonOrThrow(res, 'restoreFileVersion') as { file: CloudFile };
  // A3: aktuelle Datei zeigt jetzt auf den Inhalt der wiederhergestellten Version
  // — deren Storage-Felder aus dem Index übernehmen, falls bekannt. Die
  // Neu-Sortierung der Versionsliste (der bisherige Aktuell-Stand wird
  // archiviert) reicht der A2-Backfill nach, solange der Server lebt (bis A6).
  const versionRec = readRecord<CloudIndexFileVersionRecord>('fileVersion', versionId);
  if (versionRec) {
    patchFileIndex(fileId, {
      storageKey: versionRec.storageKey,
      storageProvider: versionRec.storageProvider,
      mimeType: versionRec.mimeType,
      sizeBytes: versionRec.sizeBytes,
    });
  }
  return data.file;
}

export async function deleteFileVersion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  versionId: string,
): Promise<void> {
  // 524a A6b-pre: direkt-fähige alte Version → die Bytes selbst beim Anbieter
  // löschen (adapter.delete) statt über den Server-Proxy, dann den Index-Record
  // entfernen. Sonst Server-Weg (onedrive), bis A6b.
  const versionRec = readRecord<CloudIndexFileVersionRecord>('fileVersion', versionId);
  if (versionRec && isClientSideProvider(versionRec.storageProvider)) {
    const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
    const adapter = fileRec ? buildFolderDirectAdapterByProvider(fileRec.folderId, versionRec.storageProvider) : null;
    // Ohne Geheimnis auf diesem Gerät die Bytes nicht löschbar → Record NICHT
    // entfernen (sonst verwaiste Bytes ohne Referenz). adapter.delete toleriert
    // 404; ein echter Fehler propagiert, der Versions-Record bleibt für Retry.
    if (adapter) {
      await adapter.delete(versionRec.storageKey);
    } else if (fileRec && versionRec.storageProvider === 'aregoland-desktop') {
      await deleteDesktopCloudKeys(fileRec.folderId, [versionRec.storageKey]);
    } else {
      throw new Error('delete_version_secret_missing');
    }
    removeAndBroadcastRecord('fileVersion', versionId);
    return;
  }
  const timestamp = Date.now();
  const canonical = `cloud-file-version-delete|${owner}|${fileId}|${versionId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(versionId)}`,
    {
      method: 'DELETE',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, signature, timestamp }),
    },
  );
  await jsonOrThrow(res, 'deleteFileVersion');
  // A3: alte Version aus dem Index entfernen + Lösch-Notiz broadcasten.
  removeAndBroadcastRecord('fileVersion', versionId);
}

export async function setFileRetention(
  _signingKey: SigningKey,
  owner: string,
  fileId: string,
  mode: RetentionMode | null,
  value: number | null,
): Promise<CloudFile> {
  // 524a A6b-pre: Per-Datei-Retention ist reine Metadaten — index-only.
  patchFileIndex(fileId, { retentionMode: mode, retentionValue: value });
  const rec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  return indexToFile(rec, owner, readTagMap().get(fileId) ?? []);
}
