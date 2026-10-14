/**
 * Aregoland — user cloud client (task 1222c, card 10.x).
 *
 * Since A6b (524cs) there is no server in this module: folder/file metadata
 * lives in the local cloud index (`cloud-index-sync.ts`, synced P2P between the
 * own devices) and the bytes travel device <-> storage provider directly
 * (home-made adapters, `cloud-storage-adapter.ts`) or via the own-device channel
 * to the own PC (`desktop-cloud-relay.ts`). The `signingKey` parameters are kept
 * for call-site stability only.
 */
import { type SigningKey } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
// 524a: the metadata index of the user cloud lives locally (cloud-index-sync.ts);
// write paths save into it and broadcast to the linked devices
// (saveAndBroadcastRecord/removeAndBroadcastRecord).
import {
  readRecords,
  readRecord,
  saveAndBroadcastRecord,
  removeAndBroadcastRecord,
  stampUpdatedAt,
  type CloudIndexFolderRecord,
  type CloudIndexFileRecord,
  type CloudIndexFileVersionRecord,
  type CloudIndexFileTagRecord,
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
  removeFolderProviderSecret,
  readFolderProviderSecrets,
  folderProviderSecretId,
  getFolderProviderSecret,
  getWalletAccountSecret,
  FOLDER_PROVIDER_SECRET_FIELDS,
} from '@/app/lib/cloud-folder-secret-sync';
// 524ay Wiring — Datei-Bytes wandern direkt Gerät↔Speicher (kein Server-Byte-
// Proxy): die Eigenbau-StorageAdapter (S3-SigV4 / WebDAV / Google-Drive-PKCE)
// plus der wiederaufnehmbare, gedrosselte Transfer-Motor.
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
import { saveFolderModeOverride } from '@/app/lib/cloud-folder-mode';
import {
  DesktopCloudOfflineError,
  uploadToDesktopCloud,
  downloadFromDesktopCloud,
  deleteInDesktopCloud,
} from '@/app/lib/desktop-cloud-relay';

export { DesktopCloudOfflineError } from '@/app/lib/desktop-cloud-relay';

/**
 * Maximum nesting depth of cloud folders (top level = 1, card 10.5). Enforced
 * here on create and move — there is no server any more that could do it.
 */
export const MAX_CLOUD_FOLDER_DEPTH = 32;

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
  /** 2996p: ms when the current content was uploaded; null = `created_at`. */
  content_at?: number | null;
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

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return items.sort((a, b) =>
    a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }));
}

// ── 524a: local cloud index <-> public API shape (converters) ─────────────────
//
// The local index (cloud-index-sync.ts) holds names/addresses in PLAIN TEXT and
// camelCase; the public shape (CloudFolder/CloudFile/…) kept the former wire
// form in snake_case so the screens did not have to change.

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
    content_at: r.contentAt ?? null,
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

// ── 524a A3: write paths into the local index + broadcast ────────────────────
//
// Every write saves into the local index and broadcasts it via device-sync to
// the linked devices. `updatedAt` is stamped NOW (LWW: this device made the
// change). Patches on a record that is not in the index are a no-op.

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

// ── Folder tree (2949: depth limit, cycle safety) ─────────────────────────────
//
// Moves are index-only and travel P2P. Two devices moving A under B and B under
// A at the same time each pass their local check, and after the sync the index
// holds a cycle: neither folder is reachable from the root any more, and a
// naive walk up the parents never ends. Every tree walk therefore goes through
// `effectiveParents`, which breaks such a cycle deterministically (the member
// with the smallest id becomes a top folder) — every device computes the same
// tree from the same records, without writing anything.

/** Parent per folder id with every cycle broken (see above). */
function effectiveParents(folders: CloudIndexFolderRecord[] = readRecords<CloudIndexFolderRecord>('folder')): Map<string, string | null> {
  const parent = new Map<string, string | null>();
  for (const f of folders) parent.set(f.id, f.parentFolderId ?? null);
  const state = new Map<string, 1 | 2>(); // 1 = on the current path, 2 = done
  for (const start of parent.keys()) {
    if (state.get(start) === 2) continue;
    const path: string[] = [];
    let cur: string | null = start;
    while (cur !== null && parent.has(cur) && state.get(cur) !== 2) {
      if (state.get(cur) === 1) {
        const cycle = path.slice(path.indexOf(cur));
        const root = cycle.reduce((a, b) => (b < a ? b : a));
        parent.set(root, null);
        break;
      }
      state.set(cur, 1);
      path.push(cur);
      cur = parent.get(cur) ?? null;
    }
    for (const id of path) state.set(id, 2);
  }
  return parent;
}

/** Depth of a folder (top level = 1); 0 for an unknown id. */
function folderDepth(folderId: string, parents: Map<string, string | null>): number {
  let depth = 0;
  let cur: string | null = folderId;
  while (cur !== null && parents.has(cur) && depth <= parents.size) {
    depth += 1;
    cur = parents.get(cur) ?? null;
  }
  return depth;
}

/** The folder itself plus all descendants (effective tree, cycle-safe). */
function folderSubtree(folderId: string, parents: Map<string, string | null>): Set<string> {
  const out = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, parent] of parents) {
      if (parent !== null && out.has(parent) && !out.has(id)) {
        out.add(id);
        grew = true;
      }
    }
  }
  return out;
}

/** Levels of the subtree below and including `folderId` (a leaf = 1). */
function subtreeHeight(folderId: string, parents: Map<string, string | null>): number {
  let height = 0;
  for (const id of folderSubtree(folderId, parents)) {
    // Depth of `id` counted from `folderId` (inclusive).
    let levels = 1;
    let cur = parents.get(id) ?? null;
    let at: string | null = id;
    while (at !== folderId && cur !== null) {
      levels += 1;
      at = cur;
      cur = parents.get(cur) ?? null;
    }
    if (levels > height) height = levels;
  }
  return height;
}

/** Remove a folder's own provider chain, its secrets and its view mode. */
function dropFolderLocalState(folderId: string): void {
  const prefix = `${folderId}:`;
  for (const r of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
    if (r.id.startsWith(prefix)) removeAndBroadcastRecord('providerAccountRef', r.id);
  }
  for (const r of readFolderProviderSecrets()) {
    if (r.id.startsWith(prefix)) removeFolderProviderSecret(r.folderId, r.position);
  }
  saveFolderModeOverride(folderId, null);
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
  const parentOf = effectiveParents();
  const topOf = (folderId: string): string => {
    let current = folderId;
    let safety = parentOf.size + 1;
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
  // 2949: archived versions occupy space at the provider too — their bytes count
  // (not as extra files) under the file's top folder. Companion mirror images
  // carry no size in the index and are a few KB each; they stay out.
  const fileById = new Map(files.map((f) => [f.id, f]));
  for (const v of readRecords<CloudIndexFileVersionRecord>('fileVersion')) {
    const file = fileById.get(v.fileId);
    if (!file) continue;
    const cat = catOf(v.mimeType || file.mimeType || '');
    const size = v.sizeBytes || 0;
    total.bytes += size;
    total.categories[cat].bytes += size;
    const entry = byTop.get(topOf(file.folderId));
    if (entry) {
      entry.bytes += size;
      entry.categories[cat].bytes += size;
    }
  }
  const folders = Array.from(byTop.values()).sort((a, b) => b.bytes - a.bytes);
  return { owner, total, folders };
}

// ── Öffentliche Lese-Pfade (524a A6a: index-only) ────────────────────────────

export async function listFolders(owner: string, parentFolderId: string | null): Promise<CloudFolder[]> {
  // 524a A6a: index-only. 2949: by the effective (cycle-broken) parent, so a
  // folder caught in a concurrent-move cycle stays reachable.
  const all = readRecords<CloudIndexFolderRecord>('folder');
  const parents = effectiveParents(all);
  const local = all
    .filter((r) => (parents.get(r.id) ?? null) === (parentFolderId ?? null))
    .map((r) => indexToFolder({ ...r, parentFolderId: parents.get(r.id) ?? null }, owner));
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
  // 2949: the depth limit (card 10.5) is enforced here — nothing else does.
  if (parentFolderId) {
    const parents = effectiveParents();
    if (!parents.has(parentFolderId)) throw new Error('folder_not_found');
    if (folderDepth(parentFolderId, parents) + 1 > MAX_CLOUD_FOLDER_DEPTH) {
      throw new Error('max_depth_exceeded');
    }
  }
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
  // 2949: refuse a cycle (into itself or a descendant) and the depth limit.
  // Concurrent moves on two devices can still meet in a cycle after the sync;
  // the reads heal that via `effectiveParents`.
  if (newParentFolderId) {
    const parents = effectiveParents();
    if (!parents.has(folderId) || !parents.has(newParentFolderId)) throw new Error('folder_not_found');
    if (folderSubtree(folderId, parents).has(newParentFolderId)) throw new Error('move_cycle');
    if (folderDepth(newParentFolderId, parents) + subtreeHeight(folderId, parents) > MAX_CLOUD_FOLDER_DEPTH) {
      throw new Error('max_depth_exceeded');
    }
  }
  patchFolderIndex(folderId, {
    parentFolderId: newParentFolderId ?? null,
    ...(becomesSubfolder ? { offloadFilter: null } : {}),
  });
  const rec = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!rec) throw new Error('folder_not_found');
  return indexToFolder(rec, owner);
}

/**
 * Delete a folder with its whole subtree. Every contained file — trashed ones
 * included — goes through the same byte delete as a permanent delete
 * (`deleteFileBytes`: current content, archived versions, companion mirror
 * images) before its records leave the index. A file whose bytes could not be
 * deleted keeps its record, and so do the folders holding it; the call then
 * throws {@link CloudFolderDeleteIncompleteError}. A retry deletes the rest. Removed folders also
 * drop their provider chain, its secrets and their view mode — before, these
 * stayed behind and kept syncing.
 */
export async function deleteFolder(signingKey: SigningKey, owner: string, folderId: string): Promise<void> {
  void signingKey;
  void owner;
  const parents = effectiveParents();
  if (!parents.has(folderId)) return;
  const subtree = folderSubtree(folderId, parents);
  const kept = new Set<string>();
  let failures = 0;
  let allSecretMissing = true;
  for (const file of readRecords<CloudIndexFileRecord>('file')) {
    if (!subtree.has(file.folderId)) continue;
    try {
      await deleteFileBytes(file);
      purgeFileLocal(file.id);
    } catch (err) {
      failures += 1;
      if (!(err instanceof Error && err.message === 'purge_secret_missing')) allSecretMissing = false;
      console.warn('[Cloud-2949] deleteFolder: bytes of a file could not be deleted:', err);
      // Keep the file's folder and every ancestor up to the deleted folder.
      let cur: string | null = file.folderId;
      while (cur !== null && subtree.has(cur) && !kept.has(cur)) {
        kept.add(cur);
        cur = parents.get(cur) ?? null;
      }
    }
  }
  // Only now: the byte deletes above still needed the folders' provider chain.
  for (const id of subtree) {
    if (kept.has(id)) continue;
    removeAndBroadcastRecord('folder', id);
    dropFolderLocalState(id);
  }
  if (failures > 0) throw new CloudFolderDeleteIncompleteError(failures, allSecretMissing);
}

/**
 * A folder could not be deleted completely: the bytes of `remaining` files
 * could not be removed at the provider, so they (and the folders holding them)
 * stay. `secretMissing`: every failure was "no storage secret on this device".
 * Same shape as the 2912w class of that name, so the two land without a clash.
 */
export class CloudFolderDeleteIncompleteError extends Error {
  constructor(readonly remaining: number, readonly secretMissing: boolean) {
    super(secretMissing ? 'purge_secret_missing' : 'folder_delete_incomplete');
    this.name = 'CloudFolderDeleteIncompleteError';
  }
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

/**
 * Why a folder has no usable upload path on this device: `adapter_unavailable`
 * = its top folder has no provider chain at all (the user has to bind storage
 * first); `upload_secret_missing` = there is a chain, but this device can serve
 * none of its positions (secret not synced here, WebDAV in a plain browser …).
 */
function noUploadPathError(folderId: string): Error {
  const prefix = `${topFolderIdLocal(folderId)}:`;
  const hasChain = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')
    .some((r) => r.id.startsWith(prefix));
  return new Error(hasChain ? 'upload_secret_missing' : 'adapter_unavailable');
}

export async function getUploadUrl(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
): Promise<UploadUrlResponse> {
  void signingKey;
  // 524a A6b-pre: file_id/storage_key/chain are seeded client-side from the
  // local index; uploadBlobWithChain (directCtx) moves the bytes device→storage.
  // There is no server path any more (A6b dropped POST /user-cloud-file/upload-url).
  const seeded = seedFolderUploadLocally(owner, folderId);
  if (seeded) return seeded;
  throw noUploadPathError(folderId);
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
    // 1224b: provider from the chain that actually took the bytes.
    storage_provider?: string;
    // 1226b: optionales Lösch-Kennzeichen (ISO-Datum), leer/null = nicht gesetzt.
    deletable_after?: string | null;
    // 851 Stufe 2: Companion-Spiegelbild (Anbieter + Schlüssel).
    preview_storage_key?: string | null;
    preview_provider?: string | null;
  },
): Promise<CloudFile> {
  void signingKey;
  const storageProvider = args.storage_provider ?? '';
  // 524a A6b-pre: the whole write path is client-side, no server commit.
  // Deliberately `isClientSideProvider`, not the platform question: the bytes
  // may have travelled via the own PC, the file row is still created here.
  // A provider without a home-made adapter (onedrive …) has no byte path at all
  // since A6b — nothing can have been uploaded there.
  if (!isClientSideProvider(storageProvider)) throw new Error(`unsupported_provider:${storageProvider}`);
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
  // Over the effective tree (2949): a folder freed from a move cycle is a top folder.
  for (const [id, parent] of effectiveParents()) {
    if (parent !== null) continue; // Provider-Kette hängt am Top-Ordner
    if (seedFolderUploadLocally(owner, id)) return id;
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
// 374-A: Die Schlüssel-Quelle wanderte vom Server-Verzeichnis
// (`/directory/public-key`, entfallen) auf den lokal aus dem id-Handshake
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
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
  // 2912w: writing worked, so the connection stands — uploads work. A failed
  // delete (access without delete right, a passing hiccup) does not make it
  // "broken"; it is tried once more and otherwise only logged.
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await adapter.delete(testKey); break; } catch (err) {
      if (attempt === 1) console.warn('[Cloud-2912w] Verbindungstest: Probe-Datei nicht löschbar:', err);
    }
  }
  return { ok: true };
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
/**
 * Storage key of a NEW version: a SIBLING of the file's own key
 * (`<fileId>.v-<versionId>`), never a child. Until 2949 it was
 * `<fileId>/v-<versionId>`, which needs `<fileId>` to be a file AND a folder at
 * once: object stores (S3, Drive) do not care, but WebDAV/Nextcloud answer the
 * MKCOL with 405 and then refuse the PUT, and the own PC fails `create_dir_all`
 * because the parent is a regular file — version uploads could not work there.
 * Existing version records keep the key they store and resolve as before.
 */
export function userCloudVersionStorageKey(owner: string, fileId: string, versionId: string): string {
  return `${userCloudStorageKey(owner, fileId)}.v-${versionId}`;
}

// Provider-Kette/Geheimnisse liegen am TOP-Ordner (der Server löst die Kette über
// die Eltern-Hierarchie auf). Client-seitig denselben Weg über den lokalen
// Ordner-Index gehen, damit auch Uploads in Unterordner direkt-seedbar sind.
//
// 1257x: exportiert, damit der Smoke-Test die ECHTE Funktion fahren kann statt
// einer Kopie im Testfile. Kein Aufrufer ausserhalb dieses Moduls.
export function topFolderIdLocal(folderId: string): string {
  // 2949: over the effective (cycle-broken) tree, the same one the lists show.
  const parents = effectiveParents();
  if (!parents.has(folderId)) return folderId;
  let current = folderId;
  let safety = parents.size + 1;
  while (safety-- > 0) {
    const parent = parents.get(current) ?? null;
    if (parent === null || !parents.has(parent)) break;
    current = parent;
  }
  return current;
}

/**
 * The folder and every ancestor up to its top folder, nearest first. A chain is
 * configured on a top folder; a top folder later moved under another one keeps
 * its chain records, so its files (at any depth) still find them (2949aa).
 */
function folderChainIdsLocal(folderId: string): string[] {
  const parents = effectiveParents();
  const ids = [folderId];
  let current = folderId;
  while (ids.length <= parents.size) {
    const parent = parents.get(current) ?? null;
    if (parent === null || !parents.has(parent)) break;
    ids.push(parent);
    current = parent;
  }
  return ids;
}

/** Does any folder of this chain still name `provider` at some position? */
function folderChainNamesProvider(folderId: string, provider: string): boolean {
  const prefixes = folderChainIdsLocal(folderId).map((fid) => `${fid}:`);
  return readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')
    .some((r) => r.provider === provider && prefixes.some((p) => r.id.startsWith(p)));
}

// Baut für (folderId, position, provider) einen Eigenbau-StorageAdapter aus dem
// client-seitig gehaltenen Provider-Config (providerAccountRef-Index, gespiegelt
// aus dem MASKIERTEN Server-Response — endpoint/bucket/accessKey/url/username)
// plus den NUR lokal/P2P gehaltenen Geheimnissen (cloud-folder-secret-sync:
// secretKey/password — NIE am Server). Erst am übergebenen Ordner, dann an jedem
// Vorfahren bis zum Top-Ordner suchen (die Kette wird auf dem Top-Ordner konfiguriert und vererbt
// sich auf die Unterordner). Fehlt etwas (sftp/onedrive, Config/Geheimnis fehlt),
// kommt null → der Aufrufer fällt graceful auf den Server-Proxy zurück (bis
// A6b/524ak den Proxy löscht). Kein Server-Kontakt für die Geheimnisse.
function buildFolderDirectAdapter(folderId: string, position: number, provider: string): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  for (const fid of folderChainIdsLocal(folderId)) {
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
  for (const fid of folderChainIdsLocal(folderId)) {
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
// → getUploadUrl meldet dann `adapter_unavailable` / `upload_secret_missing`.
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
// Adapter auflösbar). Sonst null.
// 2949: exported so the smoke drives the real function.
export function seedFileVersionUploadLocally(owner: string, fileId: string): VersionUploadUrlResponse | null {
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
    // nächsten Kandidaten; bei anderen Fehlern auf den Geräte-Kanal (eigener PC)
    // bzw. ebenfalls zum nächsten Kandidaten.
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
          console.warn(`[Cloud-524ay] Direkt-Upload ${candidate.provider} fehlgeschlagen:`, err);
          lastErr = err;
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
    // No direct path for this candidate on this device (secret missing, WebDAV
    // in a plain browser, …) or it failed: there is no server path since A6b —
    // on to the next candidate; a real direct error stays the reported one.
    lastErr = lastErr ?? new Error(`no_direct_path:${candidate.provider}`);
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('upload failed across all chain candidates');
}

/**
 * 524ay: Direkt-Download Gerät←Speicher (kein Server-Byte-Proxy), wenn der
 * Anbieter direkt-fähig ist und der Client Config+Geheimnis hat. Liefert den
 * verschlüsselten Blob oder `null`, wenn kein Direkt-Adapter da ist ODER die
 * Direkt-Übertragung scheitert — der Aufrufer versucht dann den eigenen PC
 * (Geräte-Kanal) oder meldet ehrlich, dass die Datei hier nicht erreichbar ist.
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
    console.warn(`[Cloud-524ay] Direkt-Download ${provider} fehlgeschlagen:`, err);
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
  const tagMap = readTagMap();
  return readRecords<CloudIndexFileRecord>('file')
    .filter((r) => r.deletedAt)
    .map((r) => indexToFile(r, owner, tagMap.get(r.id) ?? []));
}

export async function restoreFile(
  _signingKey: SigningKey,
  _owner: string,
  fileId: string,
): Promise<void> {
  // 524a A6b-pre: aus dem Papierkorb zurück = reine Metadaten — index-only.
  // 2949: its folder may have been deleted on another device meanwhile — then
  // the file would come back into a folder nobody can open.
  const rec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  if (!readRecord<CloudIndexFolderRecord>('folder', rec.folderId)) throw new Error('folder_gone');
  patchFileIndex(fileId, { deletedAt: null });
}

/** Is `key` still referenced by a record outside the ones being deleted? */
function storageKeyInUse(key: string, ignoreFileIds: ReadonlySet<string>, ignoreVersionIds: ReadonlySet<string>): boolean {
  for (const f of readRecords<CloudIndexFileRecord>('file')) {
    if (ignoreFileIds.has(f.id)) continue;
    if (f.storageKey === key || f.previewStorageKey === key) return true;
  }
  for (const v of readRecords<CloudIndexFileVersionRecord>('fileVersion')) {
    if (ignoreVersionIds.has(v.id) || ignoreFileIds.has(v.fileId)) continue;
    if (v.storageKey === key || v.previewStorageKey === key) return true;
  }
  return false;
}

/**
 * Delete objects of one provider in a folder's chain. Throws when this device
 * cannot reach the provider (`purge_secret_missing`) or the provider refuses —
 * the caller then keeps the records, so nothing is left without a reference.
 */
async function deleteProviderKeys(folderId: string, provider: string, keys: string[]): Promise<void> {
  if (!keys.length) return;
  const adapter = buildFolderDirectAdapterByProvider(folderId, provider);
  if (adapter) {
    // adapter.delete tolerates 404 (= already gone).
    for (const key of keys) await adapter.delete(key);
  } else if (!folderChainNamesProvider(folderId, provider)) {
    // The provider left the folder's chain after the upload: no device holds a
    // way to it any more, so the bytes cannot be deleted from anywhere. Keeping
    // the record would block the delete for good (2949aa) — it goes, as before.
    console.warn('[Cloud-2949] provider no longer in the chain; bytes stay unreachable:', provider, keys.length);
  } else if (provider === 'aregoland-desktop') {
    // Own PC, but this device does not hold the folder: the PC deletes via the
    // own-device channel; if it is off, the error propagates.
    await deleteDesktopCloudKeys(folderId, keys);
  } else {
    throw new Error('purge_secret_missing');
  }
}

/** Group (provider, key) pairs, skipping empty and still-referenced keys. */
function groupKeysByProvider(
  pairs: Array<{ provider: string | null | undefined; key: string | null | undefined }>,
  ignoreFileIds: ReadonlySet<string>,
  ignoreVersionIds: ReadonlySet<string>,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { provider, key } of pairs) {
    if (!provider || !key) continue;
    // A provider without a home-made adapter (onedrive, the former server
    // default '') has had no byte path since A6b — nothing this device or any
    // other could delete; the record may go.
    if (!isClientSideProvider(provider)) continue;
    if (storageKeyInUse(key, ignoreFileIds, ignoreVersionIds)) continue;
    const list = out.get(provider) ?? [];
    if (!list.includes(key)) list.push(key);
    out.set(provider, list);
  }
  return out;
}

/**
 * The byte half of a permanent delete: current content, every archived version
 * and every companion mirror image (851) of the file, at their providers. A key
 * another record still points at is left alone. Bookmarks have no bytes.
 * Throws on the first failure — the caller keeps the records then.
 */
async function deleteFileBytes(fileRec: CloudIndexFileRecord): Promise<void> {
  if (fileRec.externalUrl) return;
  const versions = readRecords<CloudIndexFileVersionRecord>('fileVersion').filter((v) => v.fileId === fileRec.id);
  const groups = groupKeysByProvider([
    { provider: fileRec.storageProvider, key: fileRec.storageKey },
    { provider: fileRec.previewProvider, key: fileRec.previewStorageKey },
    ...versions.flatMap((v) => [
      { provider: v.storageProvider, key: v.storageKey },
      { provider: v.previewProvider, key: v.previewStorageKey },
    ]),
  ], new Set([fileRec.id]), new Set(versions.map((v) => v.id)));
  for (const [provider, keys] of groups) await deleteProviderKeys(fileRec.folderId, provider, keys);
}

/**
 * Delete objects that were uploaded but never committed (the commit threw):
 * best effort, so a failed upload does not leave unreferenced bytes behind.
 */
export async function discardUploadedObjects(
  folderId: string,
  objects: Array<{ provider: string; storageKey: string }>,
): Promise<void> {
  const groups = groupKeysByProvider(
    objects.map((o) => ({ provider: o.provider, key: o.storageKey })),
    new Set(), new Set(),
  );
  for (const [provider, keys] of groups) {
    try { await deleteProviderKeys(folderId, provider, keys); }
    catch (err) { console.warn('[Cloud-2949] discarding uploaded objects failed:', err); }
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 2912w — enforces the retention rule (10.17) of one file, client-side and
 * write-driven (the server did this until A6b): `count` keeps the N newest old
 * versions, `days` keeps old versions archived less than X days ago. Bytes go
 * first (same delete step as purge, keys still in use stay), then the record; a
 * version whose bytes could not be deleted keeps its record and is tried again
 * at the next write. Never throws: the write that triggered it already happened.
 */
async function enforceFileRetention(fileId: string, now: number = Date.now()): Promise<void> {
  try {
    const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
    if (!fileRec) return;
    const rule = retentionForIndex(fileRec);
    const value = rule.value;
    if (rule.mode === 'all' || value == null || !Number.isFinite(value) || value < 1) return;
    const versions = readRecords<CloudIndexFileVersionRecord>('fileVersion')
      .filter((v) => v.fileId === fileId)
      .sort((a, b) => (Date.parse(b.archivedAt) || 0) - (Date.parse(a.archivedAt) || 0));
    const doomed = rule.mode === 'count'
      ? versions.slice(Math.floor(value))
      : versions.filter((v) => {
          const at = Date.parse(v.archivedAt);
          return Number.isFinite(at) && at < now - value * DAY_MS;
        });
    for (const v of doomed) {
      try {
        const groups = groupKeysByProvider([
          { provider: v.storageProvider || fileRec.storageProvider, key: v.storageKey },
          { provider: v.previewProvider, key: v.previewStorageKey },
        ], new Set(), new Set([v.id]));
        for (const [provider, keys] of groups) await deleteProviderKeys(fileRec.folderId, provider, keys);
        removeAndBroadcastRecord('fileVersion', v.id);
      } catch (err) {
        console.warn('[Cloud-2912w] Aufbewahrung: alte Version nicht löschbar, bleibt stehen:', err);
      }
    }
  } catch (err) {
    console.warn('[Cloud-2912w] Aufbewahrung nicht durchgesetzt:', err);
  }
}

/** 2912w: the cloud default changed — every file with old versions is checked. */
async function enforceRetentionForAllFiles(): Promise<void> {
  const withVersions = new Set(readRecords<CloudIndexFileVersionRecord>('fileVersion').map((v) => v.fileId));
  for (const fileId of withVersions) await enforceFileRetention(fileId);
}

export async function purgeFile(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
): Promise<void> {
  void signingKey;
  void owner;
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  // Already gone (purged on another device): nothing left to do.
  if (!fileRec) return;
  // 524a A6b-pre: the bytes (current + versions + companions) are deleted at
  // the provider by this device, then the index is cleared. Without a storage
  // secret on THIS device the bytes cannot be deleted — the record then STAYS
  // (no orphaned bytes); the device holding the secret can purge. Bookmarks
  // (no provider, no bytes) just drop their record — until 2949 they fell into
  // the dropped server route and could never be purged.
  await deleteFileBytes(fileRec);
  purgeFileLocal(fileId);
}

export interface EmptyTrashResult {
  purged: number;
  /** Ids actually purged — only their local caches may be dropped. */
  purgedIds: string[];
  /** Files that stayed in the trash. */
  failed: number;
  /** Every failure was a missing storage secret on this device. */
  secretMissing: boolean;
}

export async function emptyTrash(
  signingKey: SigningKey,
  owner: string,
): Promise<EmptyTrashResult> {
  // 524a A6b-pre: jede Papierkorb-Datei einzeln endgültig löschen.
  const trashed = readRecords<CloudIndexFileRecord>('file').filter((r) => r.deletedAt);
  const purgedIds: string[] = [];
  let failed = 0;
  let allSecretMissing = true;
  for (const f of trashed) {
    try {
      await purgeFile(signingKey, owner, f.id);
      purgedIds.push(f.id);
    } catch (err) {
      failed += 1;
      if (!(err instanceof Error && err.message === 'purge_secret_missing')) allSecretMissing = false;
      console.warn('[Cloud-524a A6b-pre] emptyTrash purge fehlgeschlagen:', err);
    }
  }
  return { purged: purgedIds.length, purgedIds, failed, secretMissing: failed > 0 && allSecretMissing };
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
 * 2949s: one own file of the index by id (deleted and external ones: null) —
 * for the checks before a cache copy may go (`cloudCopyConfirmed`).
 */
export function ownCloudFileById(owner: string, fileId: string): CloudFile | null {
  const r = readRecords<CloudIndexFileRecord>('file').find((x) => x.id === fileId);
  if (!r || r.deletedAt || r.externalUrl) return null;
  return indexToFile(r, owner, readTagMap().get(r.id) ?? []);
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
  // 2912w: the new default applies right away (10.17, on every rule save).
  await enforceRetentionForAllFiles();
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
  // Index-only: current state, old versions and retention come from the local
  // index (an empty version list means there simply are no old versions).
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!fileRec) throw new Error('file_not_found');
  const current = indexToFile(fileRec, owner, tagsForFile(fileId));
  const versions = readRecords<CloudIndexFileVersionRecord>('fileVersion')
    .filter((v) => v.fileId === fileId)
    .sort((a, b) => (Date.parse(b.archivedAt) || 0) - (Date.parse(a.archivedAt) || 0))
    .map(indexToVersion);
  return { file_id: fileId, current, versions, retention: retentionForIndex(fileRec) };
}

export async function getFileVersionUploadUrl(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  mimeType: string,
): Promise<VersionUploadUrlResponse> {
  void signingKey;
  void mimeType;
  // 524a A6b-pre: version_id + version storage_key minted locally. No server
  // path since A6b.
  const seeded = seedFileVersionUploadLocally(owner, fileId);
  if (seeded) return seeded;
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!fileRec) throw new Error('file_not_found');
  throw noUploadPathError(fileRec.folderId);
}

/** Archive the file's current content (incl. its companion) as an old version. */
function archiveCurrentContent(prev: CloudIndexFileRecord): void {
  saveAndBroadcastRecord('fileVersion', stampUpdatedAt({
    id: mintLocalVersionId(),
    updatedAt: '',
    fileId: prev.id,
    storageProvider: prev.storageProvider,
    storageKey: prev.storageKey,
    mimeType: prev.mimeType,
    sizeBytes: prev.sizeBytes,
    // 2996p: when THIS content was uploaded, not when the file was first made.
    createdAt: new Date(prev.contentAt || prev.createdAt || 0).toISOString(),
    archivedAt: new Date().toISOString(),
    previewStorageKey: prev.previewStorageKey ?? null,
    previewProvider: prev.previewProvider ?? null,
  }), 'add');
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
    /** 2949: companion mirror image of the NEW content (null = none). */
    preview_storage_key?: string | null;
    preview_provider?: string | null;
  },
): Promise<CloudFile> {
  void signingKey;
  const storageProvider = args.storage_provider ?? '';
  if (!isClientSideProvider(storageProvider)) throw new Error(`unsupported_provider:${storageProvider}`);
  // 524a A6b-pre: archive the current content locally as an old version (id
  // minted here) and patch the file onto the new content. No server commit.
  const prev = readRecord<CloudIndexFileRecord>('file', args.file_id);
  if (!prev) throw new Error('file_not_found');
  archiveCurrentContent(prev);
  // 2949: the file's companion is replaced too — otherwise every device kept
  // showing the mirror image of the old content (the old one stays with the
  // archived version and goes with its bytes).
  patchFileIndex(args.file_id, {
    storageKey: args.storage_key,
    storageProvider,
    mimeType: args.mime_type,
    sizeBytes: args.size_bytes,
    contentAt: Date.now(),
    previewStorageKey: args.preview_storage_key ?? null,
    previewProvider: args.preview_storage_key ? (args.preview_provider ?? null) : null,
  });
  await enforceFileRetention(args.file_id); // 2912w (10.17)
  const updated = readRecord<CloudIndexFileRecord>('file', args.file_id) ?? prev;
  return indexToFile(updated, owner, tagsForFile(args.file_id));
}

export async function restoreFileVersion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  versionId: string,
): Promise<CloudFile> {
  void signingKey;
  // 524a A6b-pre: restore locally. The current content is archived as an old
  // version, the chosen version becomes the current content (and leaves the
  // version list). 2949: its companion comes along (null for versions archived
  // before 2949 — the screen then makes a fresh one from the full image).
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!fileRec) throw new Error('file_not_found');
  const versionRec = readRecord<CloudIndexFileVersionRecord>('fileVersion', versionId);
  if (!versionRec || versionRec.fileId !== fileId) throw new Error('version_not_found');
  archiveCurrentContent(fileRec);
  patchFileIndex(fileId, {
    storageKey: versionRec.storageKey,
    storageProvider: versionRec.storageProvider,
    mimeType: versionRec.mimeType,
    sizeBytes: versionRec.sizeBytes,
    contentAt: Date.parse(versionRec.createdAt) || fileRec.createdAt,
    previewStorageKey: versionRec.previewStorageKey ?? null,
    previewProvider: versionRec.previewStorageKey ? (versionRec.previewProvider ?? null) : null,
  });
  removeAndBroadcastRecord('fileVersion', versionId);
  await enforceFileRetention(fileId); // 2912w (10.17)
  const updated = readRecord<CloudIndexFileRecord>('file', fileId) ?? fileRec;
  return indexToFile(updated, owner, tagsForFile(fileId));
}

export async function deleteFileVersion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  versionId: string,
): Promise<void> {
  void signingKey;
  void owner;
  // 524a A6b-pre: delete the old version's bytes (and its companion) at the
  // provider, then the record. Without a secret on this device the record
  // STAYS (no orphaned bytes); a real error propagates and the record stays
  // for a retry. 2949: a key the current content or another version still
  // points at is not deleted.
  const versionRec = readRecord<CloudIndexFileVersionRecord>('fileVersion', versionId);
  if (!versionRec) return; // already gone
  const fileRec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!fileRec) throw new Error('file_not_found');
  const groups = groupKeysByProvider([
    { provider: versionRec.storageProvider, key: versionRec.storageKey },
    { provider: versionRec.previewProvider, key: versionRec.previewStorageKey },
  ], new Set(), new Set([versionId]));
  try {
    for (const [provider, keys] of groups) await deleteProviderKeys(fileRec.folderId, provider, keys);
  } catch (err) {
    if (err instanceof Error && err.message === 'purge_secret_missing') throw new Error('delete_version_secret_missing');
    throw err;
  }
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
  await enforceFileRetention(fileId); // 2912w (10.17)
  const rec = readRecord<CloudIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  return indexToFile(rec, owner, readTagMap().get(fileId) ?? []);
}
