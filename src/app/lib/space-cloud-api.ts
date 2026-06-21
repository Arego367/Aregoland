/**
 * Aregoland — Haus-Wolke-API-Client (Aufgabe 1222d, Card 6.74 / 10.7 Phase 1)
 *
 * Wrapper um die /space-cloud-folder- und /space-cloud-file-Endpoints.
 * Parallel zu `cloud-api.ts` für die Nutzer-Wolke, aber `space_id` ist der
 * Owner. Alle Setz-Operationen tragen `x-aregoland-id`-Header + ECDSA-
 * Signatur des Aufrufers.
 *
 * 266j Sofort-Riegel: Auch die lesenden Datei-Endpunkte (Datei-Liste,
 * Download-URL, Papierkorb, Versionen, Lösch-Anträge) tragen jetzt eine
 * Gründer-Signatur als Query-Parameter (`signature` + `timestamp`) — bis die
 * gründer-signierte Delegation (266k/266l) steht, kommt nur der Haus-Gründer
 * an die Datei-Pfade. Server-Gegenstück: `checkSpaceFounderSignedGet`.
 *
 * Rollen-/Mitglieder-Filter läuft client-seitig (`SpacesScreen.tsx`); der
 * Server speichert keine Space-Membership.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';
import type { DelegationGrant } from '@/app/lib/space-cloud-delegation';
import { encryptSpaceCloudName, decryptSpaceCloudName } from '@/app/lib/space-cloud-crypto';
import { encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import {
  captureSpaceProviderChainSecretsLocal,
  distributeSpaceProviderChainSecrets,
  getSpaceFolderProviderFullConfig,
  readSpaceFolderProviderSecrets,
} from '@/app/lib/space-cloud-folder-secret-sync';
// 524bv: Direkt-Transfer der Haus-Wolke — Eigenbau-Adapter + resumabler Motor,
// genau wie die Nutzer-Wolke (524ay). Auf einem BRÜCKEN-Gerät (hält das Geheimnis)
// reden wir direkt mit dem Speicher; sonst bleibt der Server-Proxy-Fallback.
import {
  resolveStorageAdapter,
  isDirectTransferSupported,
  StorageAdapterError,
  type StorageAdapter,
} from '@/app/lib/cloud-storage-adapter';
import { uploadFile, downloadFile } from '@/app/lib/cloud-transfer-engine';
import { evaluateRoomCloudAccess, RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
// 524ca: Mitglied→Brücke-Relay — ein normales Mitglied (kein Geheimnis) schiebt
// seine Bytes P2P über eine online Brücke zum externen Speicher, statt über den
// Server-Proxy. NoBridgeOnline = keine Brücke erreichbar (bis A6b Server-Fallback).
import { relayUploadViaBridge, NoBridgeOnlineError } from '@/app/lib/space-cloud-relay';
import { getUploadRateLimitBytesPerSec } from '@/app/lib/cloud-api';
import {
  TAURI_BRIDGE_URL_PREFIX,
  isTauri,
  parseBridgeUrl,
  readBlob as tauriReadBlob,
  writeBlob as tauriWriteBlob,
} from '@/app/lib/tauri-bridge';
import {
  DesktopOfflineError,
  downloadViaDesktopBridge,
  uploadViaDesktopBridge,
  type CrossDeviceBridgeContext,
} from '@/app/lib/desktop-cross-device';
// 524a A5 — der Metadaten-Index der HAUS-Wolke lebt lokal (space-cloud-index-sync.ts)
// und gleicht sich P2P über die Haus-Sync zwischen den Mitgliedern ab. Die
// Lese-Pfade lesen index-first (Server nur noch als Backfill-Quelle); die
// Schreibwege spiegeln den Effekt in den lokalen Index und pushen ihn an die
// Mitglieder. Bis A6 (Server-Abbau) laufen die Server-Aufrufe parallel weiter.
import {
  readSpaceRecords,
  readSpaceRecord,
  internalSaveSpaceRecord,
  saveAndBroadcastSpaceRecord,
  removeAndBroadcastSpaceRecord,
  stampUpdatedAt as stampSpaceIndex,
  type SpaceIndexFolderRecord,
  type SpaceIndexFileRecord,
  type SpaceIndexFileVersionRecord,
  type SpaceIndexFileTagRecord,
  type SpaceIndexSettingsRecord,
} from '@/app/lib/space-cloud-index-sync';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface SpaceCloudFolder {
  id: string;
  owner_space_id: string;
  parent_folder_id: string | null;
  name: string;
  created_by_device_id: string;
  created_at: string;
  updated_at: string;
}

export interface SpaceCloudFile {
  id: string;
  owner_space_id: string;
  folder_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  storage_provider: string;
  storage_key: string;
  created_by_device_id: string;
  created_at: string;
  /** 1224a: MLS-Epoch der Verschlüsselung. `null` = Klartext (Pre-MLS oder
   *  Sub-MLS-Schwelle-Raum); Zahl = mit MLS-Exporter-Schlüssel dieser Epoche
   *  verschlüsselt — siehe `space-cloud-crypto.decryptSpaceFileDownload`. */
  mls_epoch: number | null;
  /** 418g: Ordner-Schlüssel-Generation, mit der der Inhalt verschlüsselt ist
   *  (SFv1, `space-cloud-folder-key.ts`). `null` = nicht über einen
   *  Ordner-Schlüssel verschlüsselt (dann zählt `mls_epoch`, sonst Klartext). */
  folder_key_id?: string | null;
  /** 1226b: ISO-Datum „darf ab dann gelöscht werden" — optional. */
  deletable_after?: string | null;
  /** 1226b: Wenn gesetzt, ist dieser Eintrag eine Cross-Owner-Audit-Spur:
   *  Datei wurde an dieses Mitglied als Patient-Kopie ausgeliefert. */
  recipient_device_id?: string | null;
  recipient_user_file_id?: string | null;
  recipient_received_at?: string | null;
  /** 1242: ISO-Timestamp wenn die Datei im Papierkorb liegt, sonst null. */
  deleted_at?: string | null;
  /** 1243: Per-Datei-Retention-Override. null = Default aus den Haus-Settings. */
  retention_mode?: 'all' | 'count' | 'days' | null;
  retention_value?: number | null;
  /** 1253: Freie Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
}

// ── 1243: Versionierung (Card 10.17) ────────────────────────────────────────

export type SpaceRetentionMode = 'all' | 'count' | 'days';

export interface SpaceCloudFileVersion {
  id: string;
  file_id: string;
  storage_provider: string;
  storage_key: string;
  mime_type: string;
  size_bytes: number;
  mls_epoch: number | null;
  /** 418g: Ordner-Schlüssel-Generation dieser Version (SFv1), falls so verschlüsselt. */
  folder_key_id?: string | null;
  created_by_device_id: string;
  created_at: string;
  archived_at: string;
}

export interface SpaceFileVersionsResponse {
  space_id: string;
  file_id: string;
  current: SpaceCloudFile;
  versions: SpaceCloudFileVersion[];
  retention: { mode: SpaceRetentionMode; value: number | null; source: 'file' | 'default' };
}

export interface SpaceCloudSettings {
  default_retention_mode: SpaceRetentionMode;
  default_retention_value: number | null;
}

export interface SpaceVersionUploadUrlResponse {
  space_id: string;
  file_id: string;
  version_id: string;
  storage_key: string;
  storage_provider: string;
  upload_url: string;
  candidates: SpaceUploadCandidate[];
}

/** 1226b: Lösch-Anfrage eines Adressaten an die Haus-Admins (Card 6.74). */
export interface SpaceCloudFileDeleteRequest {
  id: string;
  space_file_id: string;
  owner_space_id: string;
  requested_by_device_id: string;
  reason: string;
  status: 'pending' | 'accepted' | 'rejected' | string;
  decided_by_device_id: string;
  decided_at: string;
  decided_reason: string;
  created_at: string;
}

async function jsonOrThrow(res: Response, op: string): Promise<unknown> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`${op}: non-json response (status ${res.status}, content-type "${ct}")`);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`${op}: ${(data as { error?: string })?.error ?? res.status}`);
  return data;
}

// 366e — Haus-Wolke-Namen reisen mit dem Per-Epoch-MLS-Schlüssel verschlüsselt
// (Grundsatz „Server sieht nur Ciphertext"). Beim Lesen Klartext herstellen;
// Alt-/Klartext-Namen ohne Präfix bleiben unverändert. Scheitert die
// Entschlüsselung (Epoch nie gesehen → MLS-Forward-Secrecy), zeigen wir ein
// Schloss-Symbol statt zu crashen — symmetrisch zum unlesbaren Inhalt.
const LOCKED_NAME = '🔒';

async function decryptSpaceName(spaceId: string, stored: string | null | undefined): Promise<string> {
  const value = stored ?? '';
  if (!value) return value;
  try {
    return await decryptSpaceCloudName(spaceId, value);
  } catch {
    return LOCKED_NAME;
  }
}

async function decryptSpaceFolderName(spaceId: string, folder: SpaceCloudFolder): Promise<SpaceCloudFolder> {
  return { ...folder, name: await decryptSpaceName(spaceId, folder.name) };
}

async function decryptSpaceFileName(spaceId: string, file: SpaceCloudFile): Promise<SpaceCloudFile> {
  return { ...file, name: await decryptSpaceName(spaceId, file.name) };
}

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return items.sort((a, b) =>
    a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }));
}

// ── 524a A5: Übersetzung lokaler Index ⇄ Server-Wire-Form ─────────────────────
//
// Der lokale Index (space-cloud-index-sync.ts) hält Namen im KLARTEXT und in
// camelCase mit `spaceId`; die Server-Wire-Form (SpaceCloudFolder/SpaceCloudFile/…)
// ist snake_case mit `owner_space_id` und trägt Namen verschlüsselt. Hier die
// beidseitige Übersetzung. Strategie wie A2/A3 der Nutzer-Wolke: Lese-Funktionen
// bilden ihr Ergebnis zuerst aus dem Index; ist die Sicht leer, holt der Server
// den Stand (Backfill in den Index). Schreibwege spiegeln in den Index + pushen.

function indexToSpaceFolder(r: SpaceIndexFolderRecord): SpaceCloudFolder {
  return {
    id: r.id,
    owner_space_id: r.spaceId,
    parent_folder_id: r.parentFolderId,
    name: r.name, // Klartext
    created_by_device_id: r.createdByDeviceId,
    created_at: r.createdAt,
    updated_at: r.updatedAt,
  };
}

function indexToSpaceFile(r: SpaceIndexFileRecord, tags: string[]): SpaceCloudFile {
  return {
    id: r.id,
    owner_space_id: r.spaceId,
    folder_id: r.folderId,
    name: r.name, // Klartext
    mime_type: r.mimeType,
    size_bytes: r.sizeBytes,
    storage_provider: r.storageProvider,
    storage_key: r.storageKey,
    created_by_device_id: r.createdByDeviceId,
    created_at: r.createdAt,
    mls_epoch: r.mlsEpoch,
    folder_key_id: r.folderKeyId,
    deletable_after: r.deletableAfter,
    recipient_device_id: r.recipientDeviceId,
    recipient_user_file_id: r.recipientUserFileId,
    recipient_received_at: r.recipientReceivedAt,
    deleted_at: r.deletedAt,
    retention_mode: r.retentionMode,
    retention_value: r.retentionValue,
    tags,
  };
}

function indexToSpaceVersion(r: SpaceIndexFileVersionRecord): SpaceCloudFileVersion {
  return {
    id: r.id,
    file_id: r.fileId,
    storage_provider: r.storageProvider,
    storage_key: r.storageKey,
    mime_type: r.mimeType,
    size_bytes: r.sizeBytes,
    mls_epoch: r.mlsEpoch,
    folder_key_id: r.folderKeyId,
    created_by_device_id: r.createdByDeviceId,
    created_at: r.createdAt,
    archived_at: r.archivedAt,
  };
}

/** Server-Ordner (Name BEREITS entschlüsselt) → Index-Record. */
function spaceFolderToIndex(f: SpaceCloudFolder): SpaceIndexFolderRecord {
  return {
    spaceId: f.owner_space_id,
    id: f.id,
    updatedAt: f.updated_at || f.created_at || new Date(0).toISOString(),
    parentFolderId: f.parent_folder_id,
    name: f.name,
    createdByDeviceId: f.created_by_device_id,
    createdAt: f.created_at,
  };
}

/** Server-Datei (Name BEREITS entschlüsselt) → Index-Record. */
function spaceFileToIndex(f: SpaceCloudFile): SpaceIndexFileRecord {
  return {
    spaceId: f.owner_space_id,
    id: f.id,
    updatedAt: f.created_at || new Date(0).toISOString(),
    folderId: f.folder_id,
    name: f.name,
    mimeType: f.mime_type,
    sizeBytes: f.size_bytes,
    storageProvider: f.storage_provider,
    storageKey: f.storage_key,
    createdByDeviceId: f.created_by_device_id,
    createdAt: f.created_at,
    mlsEpoch: f.mls_epoch ?? null,
    folderKeyId: f.folder_key_id ?? null,
    deletableAfter: f.deletable_after ?? null,
    recipientDeviceId: f.recipient_device_id ?? null,
    recipientUserFileId: f.recipient_user_file_id ?? null,
    recipientReceivedAt: f.recipient_received_at ?? null,
    deletedAt: f.deleted_at ?? null,
    retentionMode: f.retention_mode ?? null,
    retentionValue: f.retention_value ?? null,
  };
}

/** Schlagwörter je Datei eines Hauses aus dem lokalen Tag-Topf. */
function spaceTagMap(spaceId: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const t of readSpaceRecords<SpaceIndexFileTagRecord>('fileTag', spaceId)) {
    const list = map.get(t.fileId);
    if (list) list.push(t.tag);
    else map.set(t.fileId, [t.tag]);
  }
  return map;
}

/** 524a A6a: aktuelle Tag-Liste einer Haus-Datei aus dem lokalen Index (sortiert). */
function spaceTagsForFile(spaceId: string, fileId: string): string[] {
  return [...(spaceTagMap(spaceId).get(fileId) ?? [])].sort();
}

/** Server-Datei + ihre Tags in den lokalen Index spiegeln (kein Re-Broadcast). */
function backfillSpaceFile(f: SpaceCloudFile): void {
  internalSaveSpaceRecord('file', spaceFileToIndex(f));
  for (const tag of f.tags ?? []) {
    internalSaveSpaceRecord('fileTag', {
      spaceId: f.owner_space_id,
      id: `${f.id}:${tag}`,
      updatedAt: f.created_at || new Date(0).toISOString(),
      fileId: f.id,
      tag,
    });
  }
}

/** Frisch geschriebene Server-Datei in den Index spiegeln + an die Mitglieder pushen. */
function mirrorSpaceFile(f: SpaceCloudFile): void {
  saveAndBroadcastSpaceRecord('file', stampSpaceIndex(spaceFileToIndex(f)), 'add');
}

/** Patch-Helfer: bestehenden Index-Datei-Record teil-aktualisieren + pushen. */
function patchSpaceFileIndex(fileId: string, patch: Partial<SpaceIndexFileRecord>): void {
  const existing = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!existing) return;
  saveAndBroadcastSpaceRecord('file', stampSpaceIndex({ ...existing, ...patch }));
}

export async function listSpaceFolders(actor: string, spaceId: string, parentFolderId: string | null): Promise<SpaceCloudFolder[]> {
  // 524a A6a: index-only — der Server hält die Haus-Ordner-Liste nicht mehr.
  // Der Index füllt sich über die Haus-Sync (A5), Namen liegen im Klartext.
  const wantParent = parentFolderId ?? null;
  const local = readSpaceRecords<SpaceIndexFolderRecord>('folder', spaceId)
    .filter((r) => (r.parentFolderId ?? null) === wantParent);
  return sortByName(local.map(indexToSpaceFolder));
}

// Die lesenden Haus-Wolke-Endpunkte verlangen eine Signatur des Aufrufers. GET
// hat keinen Body → `signature` + `timestamp` reisen als Query-Parameter, der
// signierende Aktor ist der x-aregoland-id-Header. Seit dem Riegel-Abbau (418i)
// prüft der Server nur Signatur (Schlüsselbesitz) + EUDI-Bann — jedes Mitglied
// kommt an die Lese-Pfade, der Inhalt liegt ohnehin verschlüsselt.
async function signedGetParams(
  signingKey: SigningKey,
  canonical: string,
  base: Record<string, string>,
): Promise<URLSearchParams> {
  const params = new URLSearchParams(base);
  const signature = await signData(signingKey, canonical);
  params.set('signature', signature);
  return params;
}

export async function listSpaceFiles(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  tagFilter?: string,
): Promise<SpaceCloudFile[]> {
  // 524a A6a: index-only — der Server hält die Haus-Datei-Liste nicht mehr.
  // Papierkorb-Dateien (`deletedAt`) bleiben außen vor — die hat
  // `listSpaceTrashFiles`. Namen liegen im Klartext im Haus-Wolke-Index (A5).
  const trimmedTag = (tagFilter ?? '').trim();
  const tags = spaceTagMap(spaceId);
  const localAll = readSpaceRecords<SpaceIndexFileRecord>('file', spaceId)
    .filter((r) => r.folderId === folderId && !r.deletedAt);
  const filtered = trimmedTag
    ? localAll.filter((r) => (tags.get(r.id) ?? []).some((t) => t.toLowerCase() === trimmedTag.toLowerCase()))
    : localAll;
  return filtered.map((r) => indexToSpaceFile(r, tags.get(r.id) ?? []));
}

export async function createSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  name: string,
  parentFolderId: string | null,
): Promise<SpaceCloudFolder> {
  const timestamp = Date.now();
  const encName = await encryptSpaceCloudName(spaceId, name); // 366e
  const canonical = `space-cloud-folder-create|${spaceId}|${actor}|${encName}|${parentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      created_by: actor,
      name: encName,
      parent_folder_id: parentFolderId ?? undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createSpaceFolder') as { folder: SpaceCloudFolder };
  const folder = await decryptSpaceFolderName(spaceId, data.folder);
  // 524a A5: in den lokalen Index spiegeln + an die Mitglieder pushen.
  saveAndBroadcastSpaceRecord('folder', stampSpaceIndex(spaceFolderToIndex(folder)), 'add');
  return folder;
}

export async function renameSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  newName: string,
): Promise<SpaceCloudFolder> {
  const timestamp = Date.now();
  const encName = await encryptSpaceCloudName(spaceId, newName); // 366e
  const canonical = `space-cloud-folder-update|${spaceId}|${folderId}|${actor}|${encName}||${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      updated_by: actor,
      name: encName,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'renameSpaceFolder') as { folder: SpaceCloudFolder };
  const folder = await decryptSpaceFolderName(spaceId, data.folder);
  // 524a A5: Index aktualisieren (Klartext-Name) + pushen.
  const existing = readSpaceRecord<SpaceIndexFolderRecord>('folder', folderId);
  saveAndBroadcastSpaceRecord('folder', stampSpaceIndex({
    ...(existing ?? spaceFolderToIndex(folder)), name: newName, spaceId, id: folderId,
  }));
  return folder;
}

export async function moveSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  newParentFolderId: string | null,
): Promise<SpaceCloudFolder> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-update|${spaceId}|${folderId}|${actor}||${newParentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      updated_by: actor,
      parent_folder_id: newParentFolderId ?? null,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'moveSpaceFolder') as { folder: SpaceCloudFolder };
  // 524a A5: nur den Eltern-Ordner im Index umhängen (Name bleibt der gecachte
  // Klartext — `data.folder.name` ist hier Ciphertext und würde ihn überschreiben).
  const existing = readSpaceRecord<SpaceIndexFolderRecord>('folder', folderId);
  if (existing) {
    saveAndBroadcastSpaceRecord('folder', stampSpaceIndex({
      ...existing, parentFolderId: newParentFolderId ?? null,
    }));
  }
  return data.folder;
}

export async function deleteSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-delete|${spaceId}|${folderId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      deleted_by: actor,
      signature, timestamp,
      ...(delegation ? { delegation } : {}),
    }),
  });
  await jsonOrThrow(res, 'deleteSpaceFolder');
  // 524a A5: den Ordner-Teilbaum im Index entfernen (Ordner + enthaltene Dateien
  // samt Tags/Versionen, rekursiv) + die Löschungen an die Mitglieder pushen.
  removeSpaceFolderSubtreeFromIndex(spaceId, folderId);
}

/** Entfernt einen Ordner samt Unterordnern, Dateien, Tags und Versionen aus dem
 *  lokalen Index und broadcastet jede Löschung (524a A5). */
function removeSpaceFolderSubtreeFromIndex(spaceId: string, folderId: string): void {
  const folders = readSpaceRecords<SpaceIndexFolderRecord>('folder', spaceId);
  const childFolders = folders.filter((f) => f.parentFolderId === folderId);
  for (const child of childFolders) removeSpaceFolderSubtreeFromIndex(spaceId, child.id);
  for (const file of readSpaceRecords<SpaceIndexFileRecord>('file', spaceId).filter((f) => f.folderId === folderId)) {
    removeSpaceFileFromIndex(spaceId, file.id);
  }
  removeAndBroadcastSpaceRecord('folder', spaceId, folderId);
}

/** Entfernt eine Datei samt Tags und Versionen aus dem lokalen Index (Broadcast). */
function removeSpaceFileFromIndex(spaceId: string, fileId: string): void {
  for (const t of readSpaceRecords<SpaceIndexFileTagRecord>('fileTag', spaceId).filter((t) => t.fileId === fileId)) {
    removeAndBroadcastSpaceRecord('fileTag', spaceId, t.id);
  }
  for (const v of readSpaceRecords<SpaceIndexFileVersionRecord>('fileVersion', spaceId).filter((v) => v.fileId === fileId)) {
    removeAndBroadcastSpaceRecord('fileVersion', spaceId, v.id);
  }
  removeAndBroadcastSpaceRecord('file', spaceId, fileId);
}

export interface SpaceUploadCandidate {
  position: number;
  provider: string;
  storage_key: string;
  upload_url: string;
  /** 1227c: Cross-Device-Bridge-Token (nur bei `provider==='aregoland-desktop'`). */
  desktop_bridge_token?: string;
}

export interface SpaceUploadUrlResponse {
  file_id: string;
  storage_key: string;
  storage_provider: string;
  upload_url: string;
  /** 1224b: alle Chain-Positionen in Reihenfolge. */
  candidates: SpaceUploadCandidate[];
}

export async function getSpaceUploadUrl(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
): Promise<SpaceUploadUrlResponse> {
  // 524ck A6b-pre: auf einer Brücke den Upload client-seitig seeden (kein Server).
  // file_id/storage_key/Kette aus den lokalen Geheimnis-Slots; der Direkt-Transfer
  // (uploadBlobToSpaceChain mit directCtx) überträgt Gerät→Speicher. Ein Mitglied
  // (kein Geheimnis) bekommt `null` → Server-Weg bzw. Relay über die Brücke (bis A6b).
  const seeded = seedSpaceFolderUploadLocally(spaceId, folderId);
  if (seeded) return seeded;
  const timestamp = Date.now();
  const canonical = `space-cloud-file-upload-url|${spaceId}|${folderId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/upload-url`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      folder_id: folderId,
      requested_by: actor,
      mime_type: 'application/octet-stream',
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'getSpaceUploadUrl') as SpaceUploadUrlResponse;
  return data;
}

export async function commitSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  args: {
    file_id: string;
    folder_id: string;
    name: string;
    mime_type: string;
    size_bytes: number;
    storage_key: string;
    /** 1224a: MLS-Epoch der Verschlüsselung — `null`/`undefined` = Klartext-Upload. */
    mls_epoch?: number | null;
    /** 418g: Ordner-Schlüssel-Generation, falls der Inhalt damit verschlüsselt ist. */
    folder_key_id?: string | null;
    /** 1224b: tatsächlich verwendeter Provider aus der Chain (leer = Server-Fallback). */
    storage_provider?: string;
    /** 1226b: optionales Lösch-Kennzeichen — ISO-Datum oder leer. */
    deletable_after?: string | null;
  },
): Promise<SpaceCloudFile> {
  const storageProvider = args.storage_provider ?? '';
  // 524ck A6b-pre: direkt-fähiger Anbieter → der ganze Schreibweg ist client-
  // seitig (Bytes liefen direkt bzw. via Brücken-Relay), KEIN Server-Commit. Der
  // Server hält die Haus-Datei-Zeile nicht; Listen/Download lesen index-first/
  // direkt. onedrive bleibt server-seitig bis A6b. mls_epoch/folder_key_id werden
  // mitgeführt (im Gegensatz zur Nutzer-Wolke).
  if (isDirectTransferSupported(storageProvider)) {
    const file: SpaceCloudFile = {
      id: args.file_id,
      owner_space_id: spaceId,
      folder_id: args.folder_id,
      name: args.name, // Klartext; Bytes liegen verschlüsselt beim Anbieter
      mime_type: args.mime_type,
      size_bytes: args.size_bytes,
      storage_provider: storageProvider,
      storage_key: args.storage_key,
      created_by_device_id: actor,
      created_at: new Date().toISOString(),
      mls_epoch: args.mls_epoch ?? null,
      folder_key_id: args.folder_key_id ?? null,
      deletable_after: args.deletable_after ?? null,
      recipient_device_id: null,
      recipient_user_file_id: null,
      recipient_received_at: null,
      deleted_at: null,
      retention_mode: null,
      retention_value: null,
      tags: [],
    };
    mirrorSpaceFile(file);
    return file;
  }
  const timestamp = Date.now();
  const epochCanon = args.mls_epoch == null ? '' : String(args.mls_epoch);
  const folderKeyCanon = args.folder_key_id ?? '';
  const providerCanon = storageProvider;
  const deletableAfter = args.deletable_after ?? '';
  const encName = await encryptSpaceCloudName(spaceId, args.name); // 366e (Name nicht im Canonical)
  const canonical = `space-cloud-file-commit|${spaceId}|${actor}|${args.file_id}|${args.folder_id}|${args.storage_key}|${epochCanon}|${providerCanon}|${deletableAfter}|${folderKeyCanon}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      committed_by: actor,
      ...args,
      name: encName,
      mls_epoch: args.mls_epoch ?? null,
      folder_key_id: args.folder_key_id ?? null,
      storage_provider: providerCanon,
      deletable_after: deletableAfter || undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'commitSpaceFile') as { file: SpaceCloudFile };
  const file = await decryptSpaceFileName(spaceId, data.file);
  mirrorSpaceFile(file); // 524a A5
  return file;
}

// ── 1226b: Lösch-Kennzeichen pro Haus-Wolke-Datei nachträglich setzen ────
export async function setSpaceFileDeletableAfter(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  deletableAfter: string | null,
  delegation?: DelegationGrant | null,
): Promise<SpaceCloudFile> {
  // 524ck A6b-pre: Lösch-Kennzeichen ist reine Metadaten — index-only.
  patchSpaceFileIndex(fileId, { deletableAfter: deletableAfter ?? null });
  const rec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  return indexToSpaceFile(rec, spaceTagsForFile(spaceId, fileId));
}

// ── 1253: Tags pro Haus-Wolke-Datei (Card 10.18) ──────────────────────
// Server-Schicht aus 1253a kennt nur Add/Remove pro Tag — siehe
// `POST /space-cloud-file/:id/tag` und `DELETE /space-cloud-file/:id/tag/:tag`.
// `tagged_by` muss dem `x-aregoland-id`-Header entsprechen (Audit-Spur).

export async function addSpaceFileTag(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  tag: string,
  delegation?: DelegationGrant | null,
): Promise<string[]> {
  const trimmed = tag.trim();
  if (!trimmed) throw new Error('addSpaceFileTag: empty tag');
  // 524a A6a: kein Server-POST mehr — Tag-Record nur lokal in den Haus-Wolke-
  // Index spiegeln + an die Mitglieder broadcasten (Haus-Sync, A5).
  saveAndBroadcastSpaceRecord('fileTag', stampSpaceIndex({
    spaceId, id: `${fileId}:${trimmed}`, updatedAt: '', fileId, tag: trimmed,
  }), 'add');
  return spaceTagsForFile(spaceId, fileId);
}

export async function removeSpaceFileTag(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  tag: string,
  delegation?: DelegationGrant | null,
): Promise<string[]> {
  const trimmed = tag.trim();
  if (!trimmed) throw new Error('removeSpaceFileTag: empty tag');
  // 524a A6a: kein Server-DELETE mehr — Tag-Record nur lokal entfernen + Lösch-
  // Notiz an die Mitglieder broadcasten (Haus-Sync, A5).
  removeAndBroadcastSpaceRecord('fileTag', spaceId, `${fileId}:${trimmed}`);
  return spaceTagsForFile(spaceId, fileId);
}

// Diff-basierter Wrapper für das Bearbeiten-Sheet — entfernt erst die
// abgewählten Tags, legt dann die neuen an.
export async function setSpaceFileTags(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  oldTags: ReadonlyArray<string>,
  newTags: ReadonlyArray<string>,
  delegation?: DelegationGrant | null,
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
    latest = await removeSpaceFileTag(signingKey, actor, spaceId, fileId, tag, delegation);
  }
  for (const tag of toAdd) {
    latest = await addSpaceFileTag(signingKey, actor, spaceId, fileId, tag, delegation);
  }
  return latest;
}

// ── 1226b: Cross-Owner-Kopie Haus → Nutzer ─────────────────────────────────

export interface CrossOwnerUploadUrlsResponse {
  space_file_id: string;
  space_storage_key: string;
  space_storage_provider: string;
  space_upload_url: string;
  patient_file_id: string;
  patient_storage_key: string;
  patient_storage_provider: string;
  patient_upload_url: string;
}

export async function getCrossOwnerUploadUrls(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  recipientDeviceId: string,
  mimeType: string,
): Promise<CrossOwnerUploadUrlsResponse> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-cross-owner-upload-urls|${spaceId}|${folderId}|${actor}|${recipientDeviceId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/cross-owner/upload-urls`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      folder_id: folderId,
      requested_by: actor,
      recipient_device_id: recipientDeviceId,
      mime_type: mimeType,
      signature, timestamp,
    }),
  });
  return await jsonOrThrow(res, 'getCrossOwnerUploadUrls') as CrossOwnerUploadUrlsResponse;
}

export async function commitCrossOwnerFile(
  signingKey: SigningKey,
  actor: string,
  args: {
    space_id: string;
    space_name: string;
    recipient_device_id: string;
    /** 366e: Public-Key des Empfängers (aus `lookupRecipientPublicKey`) — für
     *  die PWCv1-Verschlüsselung von Patient-Namen + Herkunfts-Haus-Namen. */
    recipient_public_key_jwk: JsonWebKey;
    space_file_id: string;
    space_storage_key: string;
    patient_file_id: string;
    patient_storage_key: string;
    name: string;
    mime_type: string;
    size_bytes: number;
    folder_id: string;
    mls_epoch?: number | null;
    /** 418g: Ordner-Schlüssel-Generation der Haus-Reihe (Patient-Kopie bleibt PWCv1). */
    folder_key_id?: string | null;
    deletable_after?: string | null;
  },
): Promise<{ space_file: SpaceCloudFile; patient_file: unknown }> {
  const timestamp = Date.now();
  const epochCanon = args.mls_epoch == null ? '' : String(args.mls_epoch);
  const folderKeyCanon = args.folder_key_id ?? '';
  const deletableAfter = args.deletable_after ?? '';
  // 366e: Der Name wird in zwei Schubladen gelegt — die Haus-Reihe verschlüsselt
  // mit dem MLS-Epoch-Schlüssel (Haus-Mitglieder lesen), die Patient-Reihe +
  // Herkunfts-Haus-Name mit dem PWCv1-Empfänger-Schlüssel (Patient liest sie
  // unabhängig von der MLS-Mitgliedschaft).
  const spaceName = await encryptSpaceCloudName(args.space_id, args.name);
  const patientName = await encryptStringForRecipient(
    args.recipient_device_id, args.recipient_public_key_jwk, args.name,
  );
  const sourceSpaceName = args.space_name
    ? await encryptStringForRecipient(
        args.recipient_device_id, args.recipient_public_key_jwk, args.space_name,
      )
    : '';
  const canonical = `space-cloud-file-cross-owner-commit|${args.space_id}|${actor}|${args.recipient_device_id}|${args.space_file_id}|${args.space_storage_key}|${args.patient_file_id}|${args.patient_storage_key}|${args.folder_id}|${epochCanon}|${deletableAfter}|${folderKeyCanon}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/cross-owner/commit`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      ...args,
      recipient_public_key_jwk: undefined,
      committed_by: actor,
      name: spaceName,
      patient_name: patientName,
      space_name: sourceSpaceName,
      mls_epoch: args.mls_epoch ?? null,
      folder_key_id: args.folder_key_id ?? null,
      deletable_after: deletableAfter || undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'commitCrossOwnerFile') as {
    space_file: SpaceCloudFile; patient_file: unknown;
  };
  const spaceFile = await decryptSpaceFileName(args.space_id, data.space_file);
  mirrorSpaceFile(spaceFile); // 524a A5 — die Haus-Reihe in den Index spiegeln
  return { ...data, space_file: spaceFile };
}

// ── 1226b: Lösch-Anfrage-Flow (Admin-Sicht) ───────────────────────────────
export async function listSpaceCloudFileDeleteRequests(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  status: 'pending' | 'all' = 'pending',
): Promise<SpaceCloudFileDeleteRequest[]> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-delete-requests-list|${spaceId}|${actor}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId, status, timestamp: String(timestamp),
  });
  const res = await fetch(
    `${BASE}/space-cloud-file/delete-requests?${params.toString()}`,
    { headers: { 'x-aregoland-id': actor } },
  );
  const data = await jsonOrThrow(res, 'listSpaceCloudFileDeleteRequests') as {
    requests?: SpaceCloudFileDeleteRequest[];
  };
  return Array.isArray(data.requests) ? data.requests : [];
}

export async function decideSpaceCloudFileDeleteRequest(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  requestId: string,
  decision: 'accept' | 'reject',
  reason: string,
  delegation?: DelegationGrant | null,
): Promise<{ decision: string; status: string }> {
  const timestamp = Date.now();
  const cleanReason = (reason || '').slice(0, 500);
  const canonical = `space-cloud-file-delete-request-decide|${requestId}|${actor}|${decision}|${cleanReason}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/delete-request/${encodeURIComponent(requestId)}/decide`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        decided_by: actor,
        decision,
        reason: cleanReason,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  return await jsonOrThrow(res, 'decideSpaceCloudFileDeleteRequest') as {
    decision: string; status: string;
  };
}

// ── 1224b: Provider-Chain pro Haus-Top-Ordner ──────────────────────────────

export interface SpaceFolderProviderEntry {
  position: number;
  provider: string;
  config: Record<string, unknown>;
}

export interface SpaceFolderProviderChainResponse {
  folder_id: string;
  space_id: string;
  providers: SpaceFolderProviderEntry[];
  accepted_providers: string[];
  known_providers: string[];
  default_provider: string;
}

export async function getSpaceFolderProviderChain(
  actor: string,
  spaceId: string,
  folderId: string,
): Promise<SpaceFolderProviderChainResponse> {
  const params = new URLSearchParams({ space_id: spaceId });
  const res = await fetch(
    `${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}/providers?${params.toString()}`,
    { headers: { 'x-aregoland-id': actor } },
  );
  return await jsonOrThrow(res, 'getSpaceFolderProviderChain') as SpaceFolderProviderChainResponse;
}

export async function setSpaceFolderProviderChain(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  providers: Array<{ provider: string; config?: Record<string, unknown> }>,
  delegation?: DelegationGrant | null,
): Promise<SpaceFolderProviderChainResponse> {
  const timestamp = Date.now();
  const providerCsv = providers.map((p) => p.provider).join(',');
  const canonical = `space-cloud-folder-providers|${spaceId}|${folderId}|${actor}|${providerCsv}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}/providers`,
    {
      method: 'PUT',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        updated_by: actor,
        providers,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  const result = await jsonOrThrow(res, 'setSpaceFolderProviderChain') as SpaceFolderProviderChainResponse;
  // 524bi: Die Anbieter-Geheimnisse client-seitig auf den Brücken-Geräten halten.
  // (1) SYNCHRON lokal ablegen + weggefallene Slots prunen — der lokale Store ist
  //     geschrieben, bevor wir zurückkehren (das Wiring liest kein stale Geheimnis).
  // (2) BEST-EFFORT an die übrigen Brücken (Gründer + CAP_MANAGE-Verwalter) verteilen.
  // Nicht-brechend: das obige Server-Posting bleibt parallel bestehen (der Byte-Proxy
  // signiert bis A6b/524ak weiter); der Posting-Stopp + Maskierungs-Abbau folgt mit A6b.
  try {
    const capture = captureSpaceProviderChainSecretsLocal({
      spaceId,
      folderId,
      inputProviders: providers,
      resultProviders: result.providers,
    });
    void distributeSpaceProviderChainSecrets(capture, spaceId, actor).catch(() => {});
  } catch {
    /* Der Geheimnis-Pfad darf den Chain-Set nie brechen. */
  }
  return result;
}

// ── 1224b: Upload mit Chain-Fallback (Haus-Wolke) ──────────────────────────

function isProviderFullStatusSpace(status: number): boolean {
  return status === 507 || status === 413;
}

// ── 524bv: Direkt-Transfer-Adapter der HAUS-Wolke aus dem CLIENT-State ──────
//
// Brücken-Modell (Weg B): NUR ein speicher-besitzendes Gerät (Gründer +
// CAP_MANAGE-Verwalter) hält das Speicher-Geheimnis lokal (space-cloud-folder-
// secret-sync.ts). Genau dort liefert `getSpaceFolderProviderFullConfig` die
// volle Config (non-secret + secret) und der Adapter lässt sich auflösen — auf
// jedem anderen Gerät (normales Mitglied) ist die Config `null` → kein Direkt-
// Adapter, der Aufrufer fällt graceful auf den Server-Proxy zurück (bis A6b),
// bzw. später aufs Member→Brücke-Relay (eigener Folge-Schritt). Kein Geheimnis
// verlässt je das Gerät.
function buildSpaceDirectAdapter(
  spaceId: string,
  folderId: string,
  position: number,
  provider: string,
): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  const fullConfig = getSpaceFolderProviderFullConfig(spaceId, folderId, position);
  if (!fullConfig) return null; // dieses Gerät ist keine Brücke
  try {
    return resolveStorageAdapter(provider, fullConfig);
  } catch {
    // unvollständige Config (z.B. Geheimnis noch nicht synct) → Server-Weg.
    return null;
  }
}

// Der Download kennt nur den Provider (aus der Datei-Zeile), nicht die Position
// in der Kette — über die lokalen Geheimnis-Slots dieses Ordners die erste
// passende Provider-Position nehmen, deren Adapter sich auflösen lässt.
function buildSpaceDirectAdapterByProvider(
  spaceId: string,
  folderId: string,
  provider: string,
): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  const prefix = `${spaceId}:${folderId}:`;
  for (const r of readSpaceFolderProviderSecrets()) {
    if (!r.id.startsWith(prefix) || r.provider !== provider) continue;
    const adapter = buildSpaceDirectAdapter(spaceId, folderId, r.position, provider);
    if (adapter) return adapter;
  }
  return null;
}

// ── 524ck A6b-pre: client-seitiges Seeding der Haus-Wolke-Schreibwege ─────────
// Bis A6b säte der SERVER file_id/storage_key/Provider-Kette (getSpaceUploadUrl)
// und hielt die Datei-/Versions-Zeilen. A6b-pre macht ein BRÜCKEN-Gerät (hält das
// Speicher-Geheimnis lokal) für DIREKT-fähige Anbieter (S3/WebDAV/Google) selbst-
// tragend: IDs + storage_key lokal gemintet (gleiches Muster wie der Server),
// Kandidaten aus den lokalen Anbieter-Geheimnis-Slots DIESES Ordners (gleiche
// Schlüssel-Wahl wie buildSpaceDirectAdapter, KEIN Top-Ordner-Walk), Metadaten
// index-only. Ein normales Mitglied (kein Geheimnis) seedet NICHT → `null`: es
// bleibt bis A6b auf dem Server-Weg bzw. relayt die Bytes über eine Brücke
// (524ca) — das Seeding läuft dort auf der Brücke. onedrive bleibt server-seitig.
function mintLocalSpaceFileId(): string { return `scfile-${crypto.randomUUID()}`; }
function mintLocalSpaceVersionId(): string { return `cfilever-${crypto.randomUUID()}`; }
function spaceCloudStorageKey(spaceId: string, fileId: string): string {
  return `space-cloud/${spaceId}/${fileId}`;
}
function spaceCloudVersionStorageKey(spaceId: string, fileId: string, versionId: string): string {
  return `space-cloud/${spaceId}/${fileId}/v-${versionId}`;
}

/**
 * 524ck A6b-pre: auf einem BRÜCKEN-Gerät den Upload eines Haus-Ordners lokal
 * seeden (kein Server-Aufruf). file_id/storage_key/Kette aus den lokalen
 * Anbieter-Geheimnis-Slots dieses Ordners; nur direkt-fähige Slots, deren Adapter
 * sich auflösen lässt (→ der Direkt-Upload in uploadBlobToSpaceChain greift sicher).
 * `null`, wenn dieses Gerät keine Brücke ist oder der Ordner keinen direkt-fähigen
 * Anbieter hat → der Aufrufer nimmt den Server-Weg (bis A6b).
 */
function seedSpaceFolderUploadLocally(spaceId: string, folderId: string): SpaceUploadUrlResponse | null {
  const prefix = `${spaceId}:${folderId}:`;
  const usable = readSpaceFolderProviderSecrets()
    .filter((r) => r.id.startsWith(prefix))
    .map((r) => ({ position: r.position, provider: r.provider }))
    .filter((r) => isDirectTransferSupported(r.provider)
      && buildSpaceDirectAdapter(spaceId, folderId, r.position, r.provider) != null)
    .sort((a, b) => a.position - b.position);
  if (!usable.length) return null;
  const fileId = mintLocalSpaceFileId();
  const storageKey = spaceCloudStorageKey(spaceId, fileId);
  const candidates: SpaceUploadCandidate[] = usable.map((r) => ({
    position: r.position, provider: r.provider, storage_key: storageKey, upload_url: '',
  }));
  return { file_id: fileId, storage_key: storageKey, storage_provider: candidates[0].provider, upload_url: '', candidates };
}

/**
 * 524ck A6b-pre: Versions-Upload einer Haus-Datei auf einer Brücke lokal seeden.
 * `null`, wenn die Datei nicht im Index liegt, ihr Anbieter nicht direkt-fähig ist
 * oder dieses Gerät keine Brücke ist (kein auflösbarer Adapter) → Server-Weg.
 */
function seedSpaceFileVersionUploadLocally(spaceId: string, fileId: string): SpaceVersionUploadUrlResponse | null {
  const fileRec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!fileRec || !isDirectTransferSupported(fileRec.storageProvider)) return null;
  if (buildSpaceDirectAdapterByProvider(spaceId, fileRec.folderId, fileRec.storageProvider) == null) return null;
  const versionId = mintLocalSpaceVersionId();
  const storageKey = spaceCloudVersionStorageKey(spaceId, fileId, versionId);
  const candidate: SpaceUploadCandidate = {
    position: 0, provider: fileRec.storageProvider, storage_key: storageKey, upload_url: '',
  };
  return {
    space_id: spaceId, file_id: fileId, version_id: versionId, storage_key: storageKey,
    storage_provider: fileRec.storageProvider, upload_url: '', candidates: [candidate],
  };
}

export async function uploadBlobToSpaceChain(
  candidates: SpaceUploadCandidate[],
  blob: Blob,
  contentType: string,
  crossDevice?: CrossDeviceBridgeContext,
  // 524bv: Haus-Ordner-Kontext für den Direkt-Transfer. Vorhanden + dieses Gerät
  // ist eine Brücke → direkt Gerät→Speicher (kein Server-Byte-Proxy); sonst
  // graceful Fallback auf den heutigen Server-/Bridge-Weg.
  // 524bx: `requesterDeviceId` ist das Mitglied, FÜR das die Brücke überträgt
  // (vom Mitglied→Brücke-Relay 524ca gesetzt). Fehlt es → eigene Operation der
  // Brücke (self). Vor dem Direkt-Upload prüft die Brücke die Raum-Rechte.
  directCtx?: { spaceId: string; folderId: string; requesterDeviceId?: string },
): Promise<{ provider: string; storage_key: string }> {
  if (!candidates.length) throw new Error('space upload chain leer');
  // 524ca: Mitglied-Pfad. Ist dieses Gerät KEINE Brücke (kein Geheimnis für
  // irgendeinen Kandidaten), aber ein Haus-Ordner-Kontext liegt vor, dann die
  // Bytes über eine ONLINE Brücke relayen (Mitglied↔Brücke↔Speicher) statt über
  // den Server-Byte-Proxy. Die Brücke prüft dort das Raum-Recht des Mitglieds.
  // - denied  → hart werfen (kein Server-Fallback, der das Gate umginge).
  // - keine Brücke online / Relay-Fehler → bis A6b graceful auf den heutigen
  //   Server-/Bridge-Weg unten (CEO-Hartgrenze 524ah: Byte-Pfad bricht nicht).
  if (directCtx) {
    const amBridge = candidates.some(
      (c) => buildSpaceDirectAdapter(directCtx.spaceId, directCtx.folderId, c.position, c.provider) != null,
    );
    // Nur relayen, wenn ein Kandidat überhaupt direkt-fähig ist (S3/WebDAV-nativ/
    // Google). Für aregoland-desktop/onedrive bringt das Relay nichts → direkt den
    // bestehenden Server-/Bridge-Weg nehmen (kein 8-s-Angebots-Timeout).
    const anyDirectCapable = candidates.some((c) => isDirectTransferSupported(c.provider));
    if (!amBridge && anyDirectCapable) {
      try {
        return await relayUploadViaBridge({
          spaceId: directCtx.spaceId,
          folderId: directCtx.folderId,
          candidates,
          blob,
          contentType,
        });
      } catch (err) {
        if (err instanceof RoomCloudAccessDeniedError) throw err;
        if (err instanceof NoBridgeOnlineError) {
          console.warn('[SpaceCloud-524ca] keine Brücke online — Server-Fallback (bis A6b)');
        } else {
          console.warn('[SpaceCloud-524ca] Relay fehlgeschlagen, Server-Fallback:', err);
        }
        // Fall-through auf die Kandidaten-Schleife (Server-/Bridge-Proxy).
      }
    }
  }
  let lastErr: unknown = null;
  for (const candidate of candidates) {
    // 524bv: Direkt-Upload auf einem Brücken-Gerät. Provider-voll (507/413) →
    // nächster Kandidat; anderer Fehler → Fall-through auf den Server-Weg DIESES
    // Kandidaten (CEO-Hartgrenze 524ah: Byte-Pfad bricht im Testfenster nicht).
    if (directCtx) {
      // 524bx: Brücken-Durchsetzung — die Raum-Rechte des Anfragenden VOR der
      // Operation prüfen (Hochladen). self/Brücke/raumlos = erlaubt; ein normales
      // Mitglied ohne `upload`-Recht im Raum wird hart abgewiesen (kein stiller
      // Server-Fallback, der das Gate umginge). Materiell wirksam mit 524ca.
      const access = evaluateRoomCloudAccess(directCtx.spaceId, directCtx.folderId, 'upload', directCtx.requesterDeviceId);
      if (!access.allowed) throw new RoomCloudAccessDeniedError('upload', access.roomId);
      const adapter = buildSpaceDirectAdapter(directCtx.spaceId, directCtx.folderId, candidate.position, candidate.provider);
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
          if (err instanceof StorageAdapterError && isProviderFullStatusSpace(err.status ?? 0)) {
            console.warn(`[SpaceCloud-524bv] Direkt-Provider ${candidate.provider} voll (HTTP ${err.status}) — nächster Kandidat`);
            lastErr = err;
            continue;
          }
          console.warn(`[SpaceCloud-524bv] Direkt-Upload ${candidate.provider} fehlgeschlagen, Server-Fallback:`, err);
          lastErr = err;
          // Fall-through auf den Server-/Bridge-Weg dieses Kandidaten.
        }
      }
    }
    // 524ck A6b-pre: rein client-geseedeter Kandidat (Brücke, kein Server-URL).
    // Der Direkt-Weg oben ist der einzige; scheitert er, gibt es hier nichts zu
    // versuchen — kein `fetch('')` gegen die eigene Origin (irreführender Fehler).
    // Zum nächsten Kandidaten; lastErr (echter Direkt-Fehler) bleibt.
    if (!candidate.upload_url) {
      lastErr = lastErr ?? new Error(`direct_only_no_server_url:${candidate.provider}`);
      continue;
    }
    try {
      // 1227a: aregoland-desktop-Marker — in Tauri lokal schreiben.
      // 1227c: außerhalb von Tauri + Bridge-Token + Cross-Device-Kontext →
      // Cross-Device-Relay zum Verwalter-PC (Haus-Storage-Eigentümer).
      const bridgeKey = parseBridgeUrl(candidate.upload_url);
      if (bridgeKey !== null) {
        if (isTauri()) {
          await tauriWriteBlob(bridgeKey, blob);
          return { provider: candidate.provider, storage_key: candidate.storage_key };
        }
        if (candidate.desktop_bridge_token && crossDevice) {
          try {
            await uploadViaDesktopBridge(candidate.desktop_bridge_token, blob, contentType, crossDevice);
            return { provider: candidate.provider, storage_key: candidate.storage_key };
          } catch (bridgeErr) {
            if (bridgeErr instanceof DesktopOfflineError) {
              lastErr = bridgeErr;
              continue;
            }
            lastErr = bridgeErr;
            console.warn(`[SpaceCloud-1227c] Cross-Device-Upload ${candidate.provider}:`, bridgeErr);
            continue;
          }
        }
        console.warn(`[SpaceCloud-1227a] Provider ${candidate.provider} braucht Aregoland-Desktop — überspringen`);
        lastErr = new Error(`provider_unreachable:${candidate.provider}:tauri_required`);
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
      if (isProviderFullStatusSpace(res.status)) {
        console.warn(`[SpaceCloud-1224b] Provider ${candidate.provider} voll (HTTP ${res.status}) — nächster Kandidat`);
        lastErr = new Error(`provider_full:${candidate.provider}:${res.status}`);
        continue;
      }
      const text = await res.text().catch(() => '');
      throw new Error(`space upload PUT failed (${candidate.provider}): status ${res.status} ${text.slice(0, 200)}`);
    } catch (err) {
      lastErr = err;
      console.warn(`[SpaceCloud-1224b] Provider ${candidate.provider} Fehler:`, err);
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('space upload failed across all chain candidates');
}

/**
 * 1227a/1227c: Roundtrip-Helfer für Haus-Wolke-Downloads. Erkennt
 * `tauri-bridge:<key>`-Marker und liest entweder lokal (Tauri-Webview)
 * oder über das Cross-Device-Relay (Browser mit `crossDevice`-Kontext).
 */
export async function fetchSpaceCloudBlob(
  url: string,
  mimeType: string,
  bridgeOptions?: { desktopBridgeToken?: string; crossDevice?: CrossDeviceBridgeContext },
): Promise<Blob> {
  if (url.startsWith(TAURI_BRIDGE_URL_PREFIX)) {
    if (isTauri()) {
      const key = url.slice(TAURI_BRIDGE_URL_PREFIX.length);
      return await tauriReadBlob(key, mimeType);
    }
    if (bridgeOptions?.desktopBridgeToken && bridgeOptions.crossDevice) {
      return await downloadViaDesktopBridge(bridgeOptions.desktopBridgeToken, mimeType, bridgeOptions.crossDevice);
    }
    throw new Error('cloud.desktopRequiresTauri');
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download_get_${res.status}`);
  return await res.blob();
}

/**
 * 524bv: Direkt-Download Brücke←Speicher (kein Server-Byte-Proxy), wenn dieses
 * Gerät eine Brücke ist (Geheimnis lokal) und der Anbieter direkt-fähig ist.
 * Liefert den verschlüsselten Blob oder `null` — dann nimmt der Aufrufer den
 * Server-Weg (getSpaceDownloadDescriptor + fetchSpaceCloudBlob). Spiegel von
 * `cloud-api.ts.fetchFolderBlobDirect`.
 */
export async function fetchSpaceCloudBlobDirect(
  spaceId: string,
  folderId: string,
  provider: string,
  storageKey: string,
  mimeType: string,
  // 524bx: `requesterDeviceId` ist das Mitglied, FÜR das die Brücke lädt (vom
  // Relay 524ca gesetzt). Fehlt es → eigene Operation der Brücke (self).
  opts?: { size?: number; signal?: AbortSignal; requesterDeviceId?: string },
): Promise<Blob | null> {
  // 524bx: Brücken-Durchsetzung — Raum-Recht „sehen" des Anfragenden prüfen, BEVOR
  // gelesen wird. Bei Verweigerung hart werfen (kein null-Rückfall auf den
  // Server-Weg, der das Gate umginge). self/Brücke/raumlos = erlaubt.
  const access = evaluateRoomCloudAccess(spaceId, folderId, 'see', opts?.requesterDeviceId);
  if (!access.allowed) throw new RoomCloudAccessDeniedError('see', access.roomId);
  const adapter = buildSpaceDirectAdapterByProvider(spaceId, folderId, provider);
  if (!adapter) return null;
  try {
    const bytes = await downloadFile(adapter, storageKey, { size: opts?.size, signal: opts?.signal });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer as ArrayBuffer], { type: mimeType });
  } catch (err) {
    console.warn(`[SpaceCloud-524bv] Direkt-Download ${provider} fehlgeschlagen, Server-Fallback:`, err);
    return null;
  }
}

export interface SpaceDownloadDescriptor {
  url: string;
  /** 1227c: Bridge-Token bei `tauri-bridge:`-Downloads aus einer Haus-Wolke. */
  desktopBridgeToken?: string;
}

export async function getSpaceDownloadDescriptor(
  signingKey: SigningKey, actor: string, spaceId: string, fileId: string,
): Promise<SpaceDownloadDescriptor> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-download-url|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId, file_id: fileId, timestamp: String(timestamp),
  });
  const res = await fetch(`${BASE}/space-cloud-file/download-url?${params.toString()}`, {
    headers: { 'x-aregoland-id': actor },
  });
  const data = await jsonOrThrow(res, 'getSpaceDownloadUrl') as { download_url: string; desktop_bridge_token?: string };
  return { url: data.download_url, desktopBridgeToken: data.desktop_bridge_token };
}

export async function getSpaceDownloadUrl(signingKey: SigningKey, actor: string, spaceId: string, fileId: string): Promise<string> {
  const descr = await getSpaceDownloadDescriptor(signingKey, actor, spaceId, fileId);
  return descr.url;
}

export async function deleteSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  // 524ck A6b-pre: Soft-Delete (Papierkorb) ist reine Metadaten — index-only,
  // kein Server (A6a-Muster). Die Bytes bleiben beim Anbieter, bis purgeSpaceFile
  // sie entfernt. Rechte-Durchsetzung für Mitglieder sitzt an der Brücke (524bx);
  // der Haus-Index ist geteilt (wie Tags/Settings seit A6a).
  patchSpaceFileIndex(fileId, { deletedAt: new Date().toISOString() });
}

// ── 1242: Papierkorb (Card 10.16) ──────────────────────────────────────────

export async function listSpaceTrashFiles(signingKey: SigningKey, actor: string, spaceId: string): Promise<SpaceCloudFile[]> {
  // 524a A5: index-first — Papierkorb = Dateien mit gesetztem `deletedAt`.
  const tags = spaceTagMap(spaceId);
  const local = readSpaceRecords<SpaceIndexFileRecord>('file', spaceId).filter((r) => r.deletedAt);
  if (local.length > 0) return local.map((r) => indexToSpaceFile(r, tags.get(r.id) ?? []));

  let raw: SpaceCloudFile[] = [];
  try {
    const timestamp = Date.now();
    const canonical = `space-cloud-file-trash-list|${spaceId}|${actor}|${timestamp}`;
    const params = await signedGetParams(signingKey, canonical, {
      space_id: spaceId, timestamp: String(timestamp),
    });
    const res = await fetch(
      `${BASE}/space-cloud-file/trash?${params.toString()}`,
      { headers: { 'x-aregoland-id': actor } },
    );
    const data = await jsonOrThrow(res, 'listSpaceTrashFiles') as { files?: SpaceCloudFile[] };
    raw = data.files ?? [];
  } catch {
    return [];
  }
  const decrypted = await Promise.all(raw.map((f) => decryptSpaceFileName(spaceId, f)));
  for (const f of decrypted) backfillSpaceFile(f);
  return decrypted;
}

export async function restoreSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  // 524ck A6b-pre: aus dem Papierkorb zurück = reine Metadaten — index-only.
  patchSpaceFileIndex(fileId, { deletedAt: null });
}

export async function purgeSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  const fileRec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  // 524ck A6b-pre: direkt-fähiger Anbieter → die Bytes (aktuelle Datei + alle
  // archivierten Versionen) selbst beim Anbieter löschen, dann den Index räumen.
  // Kein Server-Proxy. onedrive bleibt server-seitig bis A6b.
  if (fileRec && isDirectTransferSupported(fileRec.storageProvider)) {
    // Brücken-Modell: nur ein Geheimnis-haltendes Brücken-Gerät kann die Bytes
    // löschen. Ohne Adapter (normales Mitglied / Geheimnis fehlt) den Index-
    // Verweis NICHT entfernen (sonst verwaiste Bytes ohne Referenz) — ehrlicher
    // Fehler; ein Brücken-Gerät (Gründer/Verwalter) räumt endgültig.
    const adapter = buildSpaceDirectAdapterByProvider(spaceId, fileRec.folderId, fileRec.storageProvider);
    if (!adapter) throw new Error('purge_secret_missing');
    const keys = [
      fileRec.storageKey,
      ...readSpaceRecords<SpaceIndexFileVersionRecord>('fileVersion', spaceId)
        .filter((v) => v.fileId === fileId)
        .map((v) => v.storageKey),
    ];
    // adapter.delete toleriert 404 (= schon weg). Bei echtem Fehler propagieren
    // wir — der Index-Record bleibt, ein Retry wiederholt alles.
    for (const key of keys) await adapter.delete(key);
    removeSpaceFileFromIndex(spaceId, fileId);
    return;
  }
  const timestamp = Date.now();
  const canonical = `space-cloud-file-purge|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/purge`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      purged_by: actor,
      signature, timestamp,
      ...(delegation ? { delegation } : {}),
    }),
  });
  await jsonOrThrow(res, 'purgeSpaceFile');
  removeSpaceFileFromIndex(spaceId, fileId); // 524a A5: endgültig aus dem Index
}

export async function emptySpaceTrash(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  delegation?: DelegationGrant | null,
): Promise<{ purged: number }> {
  // 524ck A6b-pre: jede Papierkorb-Datei einzeln endgültig löschen — purgeSpaceFile
  // entscheidet je Anbieter direkt (Bytes selbst löschen, nur Brücke) vs. Server
  // (onedrive). Auf einem Mitglied ohne Geheimnis wirft purge → die Datei bleibt
  // (kein verwaister Byte-Müll), ein Brücken-Gerät leert sie später.
  const trashed = readSpaceRecords<SpaceIndexFileRecord>('file', spaceId).filter((r) => r.deletedAt);
  let purged = 0;
  for (const f of trashed) {
    try { await purgeSpaceFile(signingKey, actor, spaceId, f.id, delegation); purged++; }
    catch (err) { console.warn('[SpaceCloud-524ck] emptySpaceTrash purge fehlgeschlagen:', err); }
  }
  return { purged };
}

// ── 1243: Versionierung Haus-Wolke (Card 10.17) ─────────────────────────────

export async function getSpaceCloudSettings(
  actor: string,
  spaceId: string,
): Promise<SpaceCloudSettings> {
  // 524a A6a: index-only (Singleton-Record id = spaceId). Ohne lokalen Record
  // gilt der Default „alles behalten"; der Record entsteht beim ersten Setzen.
  const local = readSpaceRecord<SpaceIndexSettingsRecord>('settings', spaceId);
  if (local) {
    return { default_retention_mode: local.defaultRetentionMode, default_retention_value: local.defaultRetentionValue };
  }
  return { default_retention_mode: 'all', default_retention_value: null };
}

export async function setSpaceCloudSettings(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  mode: SpaceRetentionMode,
  value: number | null,
): Promise<SpaceCloudSettings> {
  // 524a A6a: kein Server-PUT mehr — Einstellungen nur lokal in den Haus-Wolke-
  // Index spiegeln + an die Mitglieder pushen (Haus-Sync, A5).
  const settings = {
    default_retention_mode: mode,
    default_retention_value: value,
  };
  saveAndBroadcastSpaceRecord('settings', stampSpaceIndex({
    spaceId, id: spaceId, updatedAt: '',
    defaultRetentionMode: settings.default_retention_mode,
    defaultRetentionValue: settings.default_retention_value,
  }));
  return settings;
}

export async function getSpaceFileVersions(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
): Promise<SpaceFileVersionsResponse> {
  // 524a A5: index-first, sofern die Datei im Index liegt. Die Aufbewahrungs-
  // Auflösung (Datei-Override sonst Haus-Default) rechnet der Client lokal.
  const fileRec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (fileRec) {
    const tags = spaceTagMap(spaceId).get(fileId) ?? [];
    const versions = readSpaceRecords<SpaceIndexFileVersionRecord>('fileVersion', spaceId)
      .filter((v) => v.fileId === fileId)
      .sort((a, b) => (b.archivedAt > a.archivedAt ? 1 : -1));
    let retention: SpaceFileVersionsResponse['retention'];
    if (fileRec.retentionMode) {
      retention = { mode: fileRec.retentionMode, value: fileRec.retentionValue, source: 'file' };
    } else {
      const settings = readSpaceRecord<SpaceIndexSettingsRecord>('settings', spaceId);
      retention = {
        mode: settings?.defaultRetentionMode ?? 'all',
        value: settings?.defaultRetentionValue ?? null,
        source: 'default',
      };
    }
    return {
      space_id: spaceId,
      file_id: fileId,
      current: indexToSpaceFile(fileRec, tags),
      versions: versions.map(indexToSpaceVersion),
      retention,
    };
  }
  const timestamp = Date.now();
  const canonical = `space-cloud-file-versions-list|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId, timestamp: String(timestamp),
  });
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/versions?${params.toString()}`,
    { headers: { 'x-aregoland-id': actor } },
  );
  return await jsonOrThrow(res, 'getSpaceFileVersions') as SpaceFileVersionsResponse;
}

export async function getSpaceFileVersionUploadUrl(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  mimeType: string,
): Promise<SpaceVersionUploadUrlResponse> {
  // 524ck A6b-pre: direkt-seedbare Datei → version_id + Versions-storage_key lokal
  // minten (kein Server-Aufruf), nur auf einer Brücke. Sonst Server-Weg (onedrive
  // bzw. Mitglied bis A6b).
  const seeded = seedSpaceFileVersionUploadLocally(spaceId, fileId);
  if (seeded) return seeded;
  const timestamp = Date.now();
  const canonical = `space-cloud-file-version-upload-url|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/versions/upload-url`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        requested_by: actor,
        mime_type: mimeType,
        signature, timestamp,
      }),
    },
  );
  return await jsonOrThrow(res, 'getSpaceFileVersionUploadUrl') as SpaceVersionUploadUrlResponse;
}

export async function commitSpaceFileVersion(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  args: {
    file_id: string;
    version_id: string;
    storage_key: string;
    mime_type: string;
    size_bytes: number;
    storage_provider?: string;
    mls_epoch?: number | null;
    /** 418g: Ordner-Schlüssel-Generation der neuen Version, falls so verschlüsselt. */
    folder_key_id?: string | null;
  },
): Promise<SpaceCloudFile> {
  const storageProvider = args.storage_provider ?? '';
  // 524ck A6b-pre: direkt-fähiger Anbieter → den bisherigen Aktuell-Stand lokal
  // als alte Version archivieren (Versions-ID lokal minten — der Server tat das
  // bisher) und die Datei auf den neuen Inhalt patchen. Kein Server-Commit.
  if (isDirectTransferSupported(storageProvider)) {
    const prev = readSpaceRecord<SpaceIndexFileRecord>('file', args.file_id);
    if (prev) {
      saveAndBroadcastSpaceRecord('fileVersion', stampSpaceIndex({
        spaceId,
        id: mintLocalSpaceVersionId(),
        updatedAt: '',
        fileId: args.file_id,
        storageProvider: prev.storageProvider,
        storageKey: prev.storageKey,
        mimeType: prev.mimeType,
        sizeBytes: prev.sizeBytes,
        mlsEpoch: prev.mlsEpoch,
        folderKeyId: prev.folderKeyId,
        createdByDeviceId: prev.createdByDeviceId,
        createdAt: prev.createdAt,
        archivedAt: new Date().toISOString(),
      }), 'add');
    }
    patchSpaceFileIndex(args.file_id, {
      storageKey: args.storage_key,
      storageProvider,
      mimeType: args.mime_type,
      sizeBytes: args.size_bytes,
      mlsEpoch: args.mls_epoch ?? null,
      folderKeyId: args.folder_key_id ?? null,
    });
    const updated = readSpaceRecord<SpaceIndexFileRecord>('file', args.file_id);
    if (!updated) throw new Error('file_not_found');
    return indexToSpaceFile(updated, spaceTagsForFile(spaceId, args.file_id));
  }
  const timestamp = Date.now();
  const epochCanon = args.mls_epoch == null ? '' : String(args.mls_epoch);
  const folderKeyCanon = args.folder_key_id ?? '';
  const providerCanon = storageProvider;
  const canonical = `space-cloud-file-version-commit|${spaceId}|${actor}|${args.file_id}|${args.version_id}|${args.storage_key}|${epochCanon}|${providerCanon}|${folderKeyCanon}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(args.file_id)}/versions/commit`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        committed_by: actor,
        version_id: args.version_id,
        storage_key: args.storage_key,
        mime_type: args.mime_type,
        size_bytes: args.size_bytes,
        storage_provider: providerCanon,
        mls_epoch: args.mls_epoch ?? null,
        folder_key_id: args.folder_key_id ?? null,
        signature, timestamp,
      }),
    },
  );
  const data = await jsonOrThrow(res, 'commitSpaceFileVersion') as { file: SpaceCloudFile };
  // 524a A5: die AKTUELLE Datei zeigt jetzt auf den neuen Inhalt — Storage-Felder
  // patchen (Name bleibt; Antwort trägt ihn verschlüsselt). Der archivierte
  // Vorgänger bekommt server-seitig eine Versions-ID, die der Client hier nicht
  // kennt — die Versionsliste reicht der Backfill nach, solange der Server lebt
  // (bis A6), analog zur Nutzer-Wolke.
  patchSpaceFileIndex(args.file_id, {
    storageKey: args.storage_key,
    storageProvider: args.storage_provider ?? '',
    mimeType: args.mime_type,
    sizeBytes: args.size_bytes,
    mlsEpoch: args.mls_epoch ?? null,
    folderKeyId: args.folder_key_id ?? null,
  });
  return data.file;
}

export async function restoreSpaceFileVersion(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  versionId: string,
  delegation?: DelegationGrant | null,
): Promise<SpaceCloudFile> {
  // 524ck A6b-pre: direkt-fähige Datei → lokal wiederherstellen. Der bisherige
  // Aktuell-Stand wird als alte Version archiviert, die gewählte Version wird
  // Aktuell-Stand (und verlässt die Versionsliste). Kein Server-Aufruf.
  const fileRecDirect = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (fileRecDirect && isDirectTransferSupported(fileRecDirect.storageProvider)) {
    const versionRec = readSpaceRecord<SpaceIndexFileVersionRecord>('fileVersion', versionId);
    if (versionRec) {
      saveAndBroadcastSpaceRecord('fileVersion', stampSpaceIndex({
        spaceId,
        id: mintLocalSpaceVersionId(),
        updatedAt: '',
        fileId,
        storageProvider: fileRecDirect.storageProvider,
        storageKey: fileRecDirect.storageKey,
        mimeType: fileRecDirect.mimeType,
        sizeBytes: fileRecDirect.sizeBytes,
        mlsEpoch: fileRecDirect.mlsEpoch,
        folderKeyId: fileRecDirect.folderKeyId,
        createdByDeviceId: fileRecDirect.createdByDeviceId,
        createdAt: fileRecDirect.createdAt,
        archivedAt: new Date().toISOString(),
      }), 'add');
      patchSpaceFileIndex(fileId, {
        storageKey: versionRec.storageKey,
        storageProvider: versionRec.storageProvider,
        mimeType: versionRec.mimeType,
        sizeBytes: versionRec.sizeBytes,
        mlsEpoch: versionRec.mlsEpoch,
        folderKeyId: versionRec.folderKeyId,
      });
      removeAndBroadcastSpaceRecord('fileVersion', spaceId, versionId);
    }
    const updated = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
    if (!updated) throw new Error('file_not_found');
    return indexToSpaceFile(updated, spaceTagsForFile(spaceId, fileId));
  }
  const timestamp = Date.now();
  const canonical = `space-cloud-file-version-restore|${spaceId}|${fileId}|${versionId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(versionId)}/restore`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        restored_by: actor,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  const data = await jsonOrThrow(res, 'restoreSpaceFileVersion') as { file: SpaceCloudFile };
  // 524a A5: aktuelle Datei zeigt jetzt auf den Inhalt der wiederhergestellten
  // Version — deren Storage-Felder aus dem Index übernehmen, falls bekannt.
  const versionRec = readSpaceRecord<SpaceIndexFileVersionRecord>('fileVersion', versionId);
  if (versionRec) {
    patchSpaceFileIndex(fileId, {
      storageKey: versionRec.storageKey,
      storageProvider: versionRec.storageProvider,
      mimeType: versionRec.mimeType,
      sizeBytes: versionRec.sizeBytes,
      mlsEpoch: versionRec.mlsEpoch,
      folderKeyId: versionRec.folderKeyId,
    });
  }
  return data.file;
}

export async function deleteSpaceFileVersion(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  versionId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  // 524ck A6b-pre: direkt-fähige alte Version → die Bytes selbst beim Anbieter
  // löschen (nur Brücke) statt über den Server-Proxy, dann den Index-Record
  // entfernen. Ohne Geheimnis (Mitglied) NICHT entfernen — ehrlicher Fehler,
  // ein Brücken-Gerät räumt. onedrive bleibt server-seitig bis A6b.
  const versionRec = readSpaceRecord<SpaceIndexFileVersionRecord>('fileVersion', versionId);
  if (versionRec && isDirectTransferSupported(versionRec.storageProvider)) {
    const fileRec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
    const adapter = fileRec
      ? buildSpaceDirectAdapterByProvider(spaceId, fileRec.folderId, versionRec.storageProvider)
      : null;
    if (!adapter) throw new Error('delete_version_secret_missing');
    await adapter.delete(versionRec.storageKey);
    removeAndBroadcastSpaceRecord('fileVersion', spaceId, versionId);
    return;
  }
  const timestamp = Date.now();
  const canonical = `space-cloud-file-version-delete|${spaceId}|${fileId}|${versionId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(versionId)}`,
    {
      method: 'DELETE',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        deleted_by: actor,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  await jsonOrThrow(res, 'deleteSpaceFileVersion');
  removeAndBroadcastSpaceRecord('fileVersion', spaceId, versionId); // 524a A5
}

export async function setSpaceFileRetention(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  mode: SpaceRetentionMode | null,
  value: number | null,
  delegation?: DelegationGrant | null,
): Promise<SpaceCloudFile> {
  // 524ck A6b-pre: Per-Datei-Retention ist reine Metadaten — index-only.
  patchSpaceFileIndex(fileId, { retentionMode: mode, retentionValue: value });
  const rec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  return indexToSpaceFile(rec, spaceTagsForFile(spaceId, fileId));
}

// ── 418f: Ordner-Schlüssel-Ablage (persistente, blinde Blob-Speicherung) ─────
// Die per ECIES gewrappten Ordner-Schlüssel (Schritt 1) werden über die
// Haus-Sync live verteilt (`space-cloud-folder-key-sync.ts`, Schritt 2). Damit
// ein Leser nach Neuinstallation / nach Offline-Phase seine Schlüssel-Blobs
// trotzdem nachholt, legt der Gründer dieselben Blobs zusätzlich in der
// server-seitigen Tabelle `space_cloud_folder_keys` ab. Der Server prüft NUR
// die Signatur des Setzers/Empfängers + den EUDI-Bann — keine „wer darf"-Liste,
// kein Mitglieder-Roster; die Blobs sind für ihn undurchsichtige Bytes.

export interface WrappedFolderKeyEntry {
  recipient_device_id: string;
  /** Base64-PWv1-Wrap-Blob aus `wrapFolderKeyForRecipient`. */
  wrapped_blob: string;
}

export interface FetchedFolderKeyBlob {
  key_id: string;
  wrapped_blob: string;
  set_by: string;
  set_at: string;
  /** 418i: Ordner, zu dem dieser Schlüssel gehört. Beim Catch-up über den ganzen
   *  Raum (`fetchAllFolderKeyBlobs`) immer gesetzt; beim Ein-Ordner-Abruf
   *  optional (der Aufrufer kennt den Ordner bereits). */
  folder_id?: string;
}

/** Gründer legt die gewrappten Blobs einer `keyId`-Generation persistent ab
 *  (ein Eintrag pro Empfänger). Liefert die Anzahl gespeicherter Einträge. */
export async function storeFolderKeyBlobs(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  keyId: string,
  entries: WrappedFolderKeyEntry[],
): Promise<number> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-key-set|${spaceId}|${folderId}|${keyId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder-key`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      folder_id: folderId,
      key_id: keyId,
      set_by: actor,
      entries,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'storeFolderKeyBlobs') as { stored?: number };
  return typeof data.stored === 'number' ? data.stored : 0;
}

/** Ein Leser holt SEINE gewrappten Ordner-Schlüssel-Blobs (alle `keyId`s eines
 *  Ordners) aus der persistenten Ablage — für die Catch-up-Entschlüsselung nach
 *  Offline-Phase / Neuinstallation. Entpackt + gecacht wird im Sync-Modul. */
export async function fetchFolderKeyBlobs(
  signingKey: SigningKey,
  recipient: string,
  spaceId: string,
  folderId: string,
): Promise<FetchedFolderKeyBlob[]> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-key-get|${spaceId}|${folderId}|${recipient}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId,
    folder_id: folderId,
    recipient_device_id: recipient,
    timestamp: String(timestamp),
  });
  const res = await fetch(`${BASE}/space-cloud-folder-key?${params.toString()}`, {
    headers: { 'x-aregoland-id': recipient },
  });
  const data = await jsonOrThrow(res, 'fetchFolderKeyBlobs') as { keys?: FetchedFolderKeyBlob[] };
  return Array.isArray(data.keys) ? data.keys : [];
}

/** 418i (Catch-up): ein Leser holt in EINEM Abruf ALLE seine gewrappten Ordner-
 *  Schlüssel-Blobs des Raums — über alle Ordner inkl. Namens-Sentinel
 *  (`__space-names__`). Nach dem Riegel-Abbau zieht ein Mitglied damit nach
 *  Offline-Phase / Neuinstallation die Inhalts- UND Namens-Schlüssel auf einmal.
 *  Jeder Eintrag trägt sein `folder_id`-Label; entpackt + gecacht wird im
 *  Sync-Modul. Server prüft nur Signatur + EUDI-Bann, kein Roster. */
export async function fetchAllFolderKeyBlobs(
  signingKey: SigningKey,
  recipient: string,
  spaceId: string,
): Promise<Array<Required<Pick<FetchedFolderKeyBlob, 'folder_id'>> & FetchedFolderKeyBlob>> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-key-get-all|${spaceId}|${recipient}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId,
    recipient_device_id: recipient,
    timestamp: String(timestamp),
  });
  const res = await fetch(`${BASE}/space-cloud-folder-key?${params.toString()}`, {
    headers: { 'x-aregoland-id': recipient },
  });
  const data = await jsonOrThrow(res, 'fetchAllFolderKeyBlobs') as { keys?: FetchedFolderKeyBlob[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  return keys.filter((k): k is Required<Pick<FetchedFolderKeyBlob, 'folder_id'>> & FetchedFolderKeyBlob => !!k.folder_id);
}

// ── Delegations-Nachweise (418w, Delegation Teil 2 / Schritt 2) ──────────────
// Spiegelt die Ordner-Schlüssel-Ablage: der Gründer legt einen gewrappten,
// signierten Berechtigungs-Nachweis (`DelegationGrant`, ECIES für genau diesen
// Empfänger verpackt) persistent ab, damit ein Mitglied ihn nach Offline-Phase /
// Neuinstallation nachholt. Der Server prüft NUR die Signatur des Setzers/
// Empfängers + den EUDI-Bann — keine Founder-Prüfung, keine Inhalts-Prüfung; der
// Blob ist für ihn undurchsichtig (anders als bei den Ordner-Schlüsseln liegt
// hier EIN Eintrag pro Empfänger, nicht eine Generation mit vielen Lesern).

export interface FetchedDelegationBlob {
  wrapped_blob: string;
  set_by: string;
  set_at: string;
}

/** Gründer legt den gewrappten Grant für genau einen Empfänger persistent ab
 *  (INSERT OR REPLACE — der jüngste Grant ersetzt den alten). */
export async function storeDelegationBlob(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  granteeDeviceId: string,
  wrappedBlob: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `space-cloud-delegation-set|${spaceId}|${granteeDeviceId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-delegation`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      grantee_device_id: granteeDeviceId,
      wrapped_blob: wrappedBlob,
      set_by: actor,
      signature, timestamp,
    }),
  });
  await jsonOrThrow(res, 'storeDelegationBlob');
}

/** Ein Mitglied holt SEINEN gewrappten Delegations-Nachweis aus der Ablage
 *  (Offline-Catch-up). `null`, wenn keiner abgelegt ist. */
export async function fetchDelegationBlob(
  signingKey: SigningKey,
  recipient: string,
  spaceId: string,
): Promise<FetchedDelegationBlob | null> {
  const timestamp = Date.now();
  const canonical = `space-cloud-delegation-get|${spaceId}|${recipient}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId,
    grantee_device_id: recipient,
    timestamp: String(timestamp),
  });
  const res = await fetch(`${BASE}/space-cloud-delegation?${params.toString()}`, {
    headers: { 'x-aregoland-id': recipient },
  });
  const data = await jsonOrThrow(res, 'fetchDelegationBlob') as { grant?: FetchedDelegationBlob | null };
  return data.grant ?? null;
}
