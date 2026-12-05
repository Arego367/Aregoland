/**
 * Aregoland — Haus-Wolke-API-Client (Aufgabe 1222d, Card 6.74 / 10.7 Phase 1)
 *
 * Ursprünglich ein Wrapper um die /space-cloud-folder- und /space-cloud-file-
 * Endpoints. Seit A6b (524cs) führen die Geräte die Haus-Wolke selbst; die
 * letzten Server-Rückfälle (Papierkorb, Versionen, onedrive-Commit) sind mit
 * 2961e ausgebaut — dieses Modul ruft keinen Server mehr.
 * Parallel zu `cloud-api.ts` für die Nutzer-Wolke, aber `space_id` ist der
 * Owner. Alle Setz-Operationen tragen `x-aregoland-id`-Header + ECDSA-
 * Signatur des Aufrufers.
 *
 * 266j Sofort-Riegel: Auch die lesenden Datei-Endpunkte (Datei-Liste,
 * Download-URL, Papierkorb, Versionen, Lösch-Anträge) tragen jetzt eine
 * Gründer-Signatur als Query-Parameter (`signature` + `timestamp`) — bis die
 * gründer-signierte Delegation (266k/266l) steht, kommt nur der Haus-Gründer
 * an die Datei-Pfade. (Die Server-Gegenstücke fielen mit A6b, 2949r.)
 *
 * Rollen-/Mitglieder-Filter läuft client-seitig (`SpacesScreen.tsx`); der
 * Server speichert keine Space-Membership.
 */
import { hausDeviceId } from '@/app/lib/identities/haus-identity';
import type { SigningKey } from '@/app/auth/crypto';

import type { DelegationGrant } from '@/app/lib/space-cloud-delegation';
import {
  captureSpaceProviderChainSecretsLocal,
  distributeSpaceProviderChainSecrets,
  isSpaceFounderDevice,
} from '@/app/lib/space-cloud-folder-secret-sync';
// 524bv: Direkt-Transfer der Haus-Wolke — Eigenbau-Adapter + resumabler Motor,
// genau wie die Nutzer-Wolke (524ay). Auf einem BRÜCKEN-Gerät (hält das Geheimnis)
// reden wir direkt mit dem Speicher; sonst bleibt der Server-Proxy-Fallback.
import {
  resolveStorageAdapter,
  isDirectTransferSupported,
  isClientSideProvider,
  StorageAdapterError,
  type StorageAdapter,
} from '@/app/lib/cloud-storage-adapter';
import { uploadFile, downloadFile } from '@/app/lib/cloud-transfer-engine';
import { evaluateRoomCloudAccess, RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
// 524ca: Mitglied→Brücke-Relay — ein normales Mitglied (kein Geheimnis) schiebt
// seine Bytes P2P über eine online Brücke zum externen Speicher, statt über den
// Server-Proxy. NoBridgeOnline = keine Brücke erreichbar (bis A6b Server-Fallback).
import { relayUploadViaBridge, relayDownloadViaBridge, NoBridgeOnlineError, bridgeSlotConfig } from '@/app/lib/space-cloud-relay';
import { decryptSpaceFileBlob } from '@/app/lib/space-cloud-crypto';
import { getUploadRateLimitBytesPerSec, getDownloadRateLimitBytesPerSec } from '@/app/lib/cloud-api';
import {
  isTauri,
  parseBridgeUrl,
  writeBlob as tauriWriteBlob,
} from '@/app/lib/tauri-bridge';
import { isDesktopShell } from '@/app/lib/desktop-updater';
import { cardsReady, whenCards, queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';

// 524a A5 — der Metadaten-Index der HAUS-Wolke lebt lokal (space-cloud-index-sync.ts)
// und gleicht sich P2P über die Haus-Sync zwischen den Mitgliedern ab. Die
// Lese-Pfade lesen index-first (Server nur noch als Backfill-Quelle); die
// Schreibwege spiegeln den Effekt in den lokalen Index und pushen ihn an die
// Mitglieder. Bis A6 (Server-Abbau) laufen die Server-Aufrufe parallel weiter.
import {
  readSpaceRecords,
  readSpaceRecord,
  spaceChainFolderId,
  saveAndBroadcastSpaceRecord,
  removeAndBroadcastSpaceRecord,
  stampUpdatedAt as stampSpaceIndex,
  type SpaceIndexFolderRecord,
  type SpaceIndexFileRecord,
  type SpaceIndexFileVersionRecord,
  type SpaceIndexFileDeleteRequestRecord,
} from '@/app/lib/space-cloud-index-sync';

// 3835ct: the house cloud's API rules are the core's (`core/src/cards/cloud/house_api.rs`,
// part `houseApi`, card 10 10.57): the views and records, the lists and the
// tag filter, the folder tree, the purge keys, the archived copies, the delete
// requests, the provider chain (the accepted providers: S3 style and WebDAV,
// „Eigener PC" only in the desktop shell), settings, versions and key forms.
// This device's slots and a full storage are part `houseRelay`'s.
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseApi: q });
const askRelay = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseRelay: q });
const J = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);
const J2 = <T>(text: string): T => JSON.parse(text) as T;
/** Every way in waits for the cards module (its rules are read synchronously below). */
const ready = async (): Promise<void> => { if (!cardsReady()) await whenCards(); };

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
  /** 2996p: ISO time the current content was uploaded; null = `created_at`. */
  content_at?: string | null;
  /** 1224a: MLS-Epoch der Verschlüsselung. `null` = Klartext (Pre-MLS oder
   *  Sub-MLS-Schwelle-Raum); Zahl = mit MLS-Exporter-Schlüssel dieser Epoche
   *  verschlüsselt — siehe `space-cloud-crypto.decryptSpaceFileDownload`. */
  mls_epoch: number | null;
  /** 418g: Ordner-Schlüssel-Generation, mit der der Inhalt verschlüsselt ist
   *  (SFv1, `space-cloud-folder-key.ts`). `null` = nicht über einen
   *  Ordner-Schlüssel verschlüsselt (dann zählt `mls_epoch`, sonst Klartext). */
  folder_key_id?: string | null;
  /** 3642af: SHA-256 hex of the plain content (signed in the index record); null = from before. */
  content_hash?: string | null;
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
  return J2(ask<string>({ q: 'folderView', record: J(r) }));
}

function indexToSpaceFile(r: SpaceIndexFileRecord, tags: string[]): SpaceCloudFile {
  return J2(ask<string>({ q: 'fileView', record: J(r), tags: J(tags) }));
}

function indexToSpaceVersion(r: SpaceIndexFileVersionRecord): SpaceCloudFileVersion {
  return J2(ask<string>({ q: 'versionView', record: J(r) }));
}

/** Server-Ordner (Name BEREITS entschlüsselt) → Index-Record. */
function spaceFolderToIndex(f: SpaceCloudFolder): SpaceIndexFolderRecord {
  return J2(ask<string>({ q: 'folderRecord', view: J(f) }));
}

/** Server-Datei (Name BEREITS entschlüsselt) → Index-Record. */
function spaceFileToIndex(f: SpaceCloudFile): SpaceIndexFileRecord {
  return J2(ask<string>({ q: 'fileRecord', view: J(f) }));
}


/** 524a A6a: aktuelle Tag-Liste einer Haus-Datei aus dem lokalen Index (sortiert). */
function spaceTagsForFile(spaceId: string, fileId: string): string[] {
  return J2(ask<string>({ q: 'tags', spaceId, fileId: J(fileId) }));
}

// ── 3835ct: the house cloud's API rules, one by one ──────────────────────────

/** The folders under `parent` (`null` = top level), as views — sorted by name by the caller. */
function foldersUnder(spaceId: string, parent: string | null): SpaceCloudFolder[] {
  return J2(ask<string>({ q: 'folders', spaceId, parent: J(parent) }));
}

/** A folder's files outside the trash; with a tag, only those carrying it (any case). */
function filesIn(spaceId: string, folderId: string, tagFilter?: string): SpaceCloudFile[] {
  return J2(ask<string>({ q: 'files', spaceId, folderId: J(folderId), tag: J(tagFilter) }));
}

/** The trashed files of a house. */
function trashOf(spaceId: string): SpaceCloudFile[] {
  return J2(ask<string>({ q: 'trash', spaceId }));
}

/** The tag edit: which tags go and which come, compared trimmed and in lower case. */
function tagDiff(oldTags: ReadonlyArray<string>, newTags: ReadonlyArray<string>): { remove: string[]; add: string[] } {
  return J2(ask<string>({ q: 'tagDiff', old: J(oldTags), new: J(newTags) }));
}

/** A new folder: the view the caller gets and the index record made from it. */
function newFolder(spaceId: string, id: string, parent: string | null, name: string, actor: string, nowIso: string): { view: SpaceCloudFolder; record: SpaceIndexFolderRecord } {
  return J2(ask<string>({ q: 'newFolder', spaceId, id, parent: J(parent), name: J(name), actor, now: nowIso }));
}

/** A committed file on a direct-capable provider: the view. */
function newFile(
  spaceId: string,
  actor: string,
  nowIso: string,
  storageProvider: string,
  args: { file_id: string; folder_id: string; name: string; mime_type: string; size_bytes: number; storage_key: string; mls_epoch?: number | null; folder_key_id?: string | null; content_hash: string; deletable_after?: string | null },
): SpaceCloudFile {
  return J2(ask<string>({ q: 'newFile', spaceId, actor, now: nowIso, provider: storageProvider, args: J(args) }));
}

/** One more level under `parent` must fit. */
function createFolderOk(spaceId: string, parent: string | null): boolean {
  return ask<boolean>({ q: 'createOk', spaceId, parent: J(parent) });
}

/** Not into itself or below itself, and the moved subtree still fits; the refusal or null. */
function moveFolderCheck(spaceId: string, folderId: string, newParent: string | null): string | null {
  return ask<string | null>({ q: 'moveCheck', spaceId, folderId: J(folderId), parent: J(newParent) });
}

/** A folder and every folder below it. */
function folderSubtree(spaceId: string, folderId: string): string[] {
  return J2(ask<string>({ q: 'subtree', spaceId, folderId: J(folderId) }));
}

/** The files (trashed ones too) lying in a subtree. */
function subtreeFiles(spaceId: string, subtree: string[]): SpaceIndexFileRecord[] {
  return J2(ask<string>({ q: 'subtreeFiles', spaceId, subtree: J(subtree) }));
}

/** A file stays: its folder and those above it inside the subtree stay with it. */
function keepHolders(spaceId: string, from: string, subtree: string[], keep: string[]): string[] {
  return J2(ask<string>({ q: 'keepUp', spaceId, from: J(from), subtree: J(subtree), keep: J(keep) }));
}

/** The keys a permanent delete removes: the content and every version, each once, none another record still uses. */
function purgeKeys(spaceId: string, fileRec: SpaceIndexFileRecord): string[] {
  return J2(ask<string>({ q: 'purgeKeys', spaceId, file: J(fileRec) }));
}

/** A first content hash binds only to a record without one that still points at the body read. */
function contentHashOk(existing: SpaceIndexFileRecord, storageKey: string, contentHash: string): boolean {
  return ask<boolean>({ q: 'contentHashOk', record: J(existing), storageKey: J(storageKey), contentHash: J(contentHash) });
}

/** The archived copy of a file's current state. */
function archiveRecord(spaceId: string, versionId: string, fileId: string, prev: SpaceIndexFileRecord, nowIso: string): SpaceIndexFileVersionRecord {
  return J2(ask<string>({ q: 'archiveRecord', spaceId, id: versionId, fileId: J(fileId), prev: J(prev), now: nowIso }));
}

/** A member's delete request. */
function newDeleteRequest(spaceId: string, id: string, nowIso: string, spaceFileId: string, requestedByDeviceId: string, reason: string): SpaceIndexFileDeleteRequestRecord {
  return J2(ask<string>({ q: 'newDeleteRequest', spaceId, id, now: nowIso, spaceFileId: J(spaceFileId), requestedBy: requestedByDeviceId, reason: J(reason) }));
}

/** The decision as a new stamp of the same request. */
function decidedRequest(rec: SpaceIndexFileDeleteRequestRecord, accept: boolean, actor: string, nowIso: string, reason: string): SpaceIndexFileDeleteRequestRecord {
  return J2(ask<string>({ q: 'decided', record: J(rec), accept, actor, now: nowIso, reason: J(reason) }));
}

/** A house's delete requests (only the open ones unless `all`). */
function deleteRequestsOf(spaceId: string, all: boolean): SpaceCloudFileDeleteRequest[] {
  return J2(queryCardOr<string, string>(CoreCard.Cloud, { houseApi: { q: 'deleteRequests', spaceId, all } }, '[]'));
}


/** The folder's chain on this device: its slots by position, without secrets. */
function chainOf(spaceId: string, folderId: string, desktopShell: boolean): SpaceFolderProviderChainResponse {
  return J2(ask<string>({ q: 'chain', spaceId, folderId, desktopShell }));
}

/** A chain just set: positions from the input order, the non-secret config. */
function chainResult(spaceId: string, folderId: string, bound: Array<{ provider: string; config?: Record<string, unknown> }>, desktopShell: boolean): SpaceFolderProviderChainResponse {
  return J2(ask<string>({ q: 'chainResult', spaceId, folderId, bound: J(bound), desktopShell }));
}

/** The configs of this folder's „Eigener PC" slots, in store order. */
function desktopSlotConfigs(spaceId: string, folderId: string): Array<Record<string, unknown> | undefined> {
  return J2(ask<string>({ q: 'desktopConfigs', spaceId, folderId }));
}

/** The house's default retention (all versions when none was set). */
function settingsOf(spaceId: string): SpaceCloudSettings {
  return J2(ask<string>({ q: 'settings', spaceId }));
}

/** A file's current state, its versions newest first and the retention it follows; null when unknown. */
function fileVersionsOf(spaceId: string, fileId: string): SpaceFileVersionsResponse | null {
  const out = ask<string | null>({ q: 'versions', spaceId, fileId: J(fileId) });
  return out === null ? null : J2(out);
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

/**
 * 3642af: Binds a body from before `contentHash` to its record — the first
 * device with write rights that opened it records the plaintext hash, signed
 * with the record, so from then on no other body opens under it. Only when the
 * record still has none and still points at the body that was read (a newer
 * version in between keeps its own). Returns whether it wrote.
 */
export function recordSpaceFileContentHash(fileId: string, storageKey: string, contentHash: string): boolean {
  const existing = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!existing || !contentHashOk(existing, storageKey, contentHash)) return false;
  saveAndBroadcastSpaceRecord('file', stampSpaceIndex({ ...existing, contentHash }));
  return true;
}

export async function listSpaceFolders(actor: string, spaceId: string, parentFolderId: string | null): Promise<SpaceCloudFolder[]> {
  await ready();
  // 524a A6a: index-only — der Server hält die Haus-Ordner-Liste nicht mehr.
  // Der Index füllt sich über die Haus-Sync (A5), Namen liegen im Klartext.
  return sortByName(foldersUnder(spaceId, parentFolderId ?? null));
}

/**
 * A house folder's name from the synced folder index, or `null` when this
 * device has no record of it (yet). The index reaches EVERY member through the
 * house sync with the names in plain text — unlike the provider chain, which
 * only bridge devices hold (5924: an admin without the bridge secrets saw the
 * raw folder id because the name was read from the bridge-only list).
 */
export function getSpaceFolderName(spaceId: string, folderId: string): string | null {
  const r = readSpaceRecord<SpaceIndexFolderRecord>('folder', folderId);
  if (!r || r.spaceId !== spaceId) return null;
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  return name ? name : null;
}

export async function listSpaceFiles(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  tagFilter?: string,
): Promise<SpaceCloudFile[]> {
  await ready();
  // 524a A6a: index-only — der Server hält die Haus-Datei-Liste nicht mehr.
  // Papierkorb-Dateien (`deletedAt`) bleiben außen vor — die hat
  // `listSpaceTrashFiles`. Namen liegen im Klartext im Haus-Wolke-Index (A5).
  return filesIn(spaceId, folderId, tagFilter);
}

/**
 * Maximale Verschachtelungs-Tiefe der Haus-Wolke-Ordner (Top-Ebene = 1), für
 * die Meldung der Oberfläche. Die Grenze selbst hält der Kern (part `houseApi`,
 * `createOk`/`moveCheck`, 3835ct) — beide Zahlen gleich halten.
 */
export const MAX_SPACE_CLOUD_FOLDER_DEPTH = 32;




export async function createSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  name: string,
  parentFolderId: string | null,
): Promise<SpaceCloudFolder> {
  await ready();
  void signingKey;
  // A6b (524cs): Haus-Ordner sind reine Metadaten — index-only, id client-seitig
  // gemintet, Klartext-Name direkt in den Haus-Index (kein Server: POST
  // /space-cloud-folder ist gedroppt). Der Index gleicht über die Haus-Sync ab.
  if (!createFolderOk(spaceId, parentFolderId ?? null)) throw new Error('max_depth_exceeded');
  const { view: folder, record } = newFolder(spaceId, `scfolder-${crypto.randomUUID()}`, parentFolderId ?? null, name, actor, new Date().toISOString());
  saveAndBroadcastSpaceRecord('folder', stampSpaceIndex(record), 'add');
  return folder;
}

export async function renameSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  newName: string,
): Promise<SpaceCloudFolder> {
  await ready();
  void signingKey;
  void actor;
  // A6b (524cs): index-only — Klartext-Name direkt patchen, kein Server (PATCH
  // /space-cloud-folder ist gedroppt).
  const existing = readSpaceRecord<SpaceIndexFolderRecord>('folder', folderId);
  if (!existing) throw new Error('folder_not_found');
  const updated = stampSpaceIndex({ ...existing, name: newName, spaceId, id: folderId });
  saveAndBroadcastSpaceRecord('folder', updated);
  return indexToSpaceFolder(updated);
}

export async function moveSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  newParentFolderId: string | null,
): Promise<SpaceCloudFolder> {
  await ready();
  void signingKey;
  void actor;
  // A6b (524cs): index-only — nur den Eltern-Ordner umhängen, kein Server (PATCH
  // /space-cloud-folder ist gedroppt).
  const existing = readSpaceRecord<SpaceIndexFolderRecord>('folder', folderId);
  if (!existing) throw new Error('folder_not_found');
  // Not into itself or below itself (that would cut the subtree off the tree as
  // a cycle), and the moved subtree must still fit under the depth limit.
  const refused = moveFolderCheck(spaceId, folderId, newParentFolderId ?? null);
  if (refused) throw new Error(refused);
  const updated = stampSpaceIndex({ ...existing, parentFolderId: newParentFolderId ?? null });
  saveAndBroadcastSpaceRecord('folder', updated);
  return indexToSpaceFolder(updated);
}

export async function deleteSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  await ready();
  void signingKey;
  void actor;
  void delegation;
  // A6b (524cs): no server (DELETE /space-cloud-folder is gone). 2912w: every
  // file of the subtree (trashed ones too) goes through the same byte step as
  // purgeSpaceFile — content and every version at the house storage — and only
  // then out of the index. Until 2912w only the records went, and the bytes lay
  // at the provider for good with nothing pointing at them. What could not be
  // deleted stays, with the folders holding it.
  const subtree = folderSubtree(spaceId, folderId);
  let keep: string[] = [];
  const reasons: string[] = [];
  for (const file of subtreeFiles(spaceId, subtree)) {
    try {
      await deleteSpaceFileBytes(spaceId, file);
      await removeSpaceFileFromIndex(spaceId, file.id);
    } catch (err) {
      reasons.push(err instanceof Error ? err.message : String(err));
      keep = keepHolders(spaceId, file.folderId, subtree, keep);
    }
  }
  for (const id of subtree) {
    if (!keep.includes(id)) await removeAndBroadcastSpaceRecord('folder', spaceId, id);
  }
  if (reasons.length) throw new SpaceFolderDeleteIncompleteError(reasons.length, reasons);
}

/**
 * 2912w — a house folder could not be deleted completely: the bytes of
 * `remaining` files could not be removed at the house storage, so they (and the
 * folders holding them) stay. The message is the one reason when all failures
 * share it (`purge_secret_missing` on a device without the storage,
 * `unsupported_provider:<p>`), otherwise `folder_delete_incomplete`.
 */
export class SpaceFolderDeleteIncompleteError extends Error {
  constructor(readonly remaining: number, reasons: string[]) {
    // 5201e: the message (the one reason all share, else folder_delete_incomplete) is the core's.
    super(ask<string>({ q: 'folderDeleteMessage', reasons }));
    this.name = 'SpaceFolderDeleteIncompleteError';
  }
}

/**
 * 2912w — the byte half of a permanent delete in the house cloud: the file's
 * current content and every archived version at the house storage; a key
 * another record still points at is left alone. Bridge model: only a device
 * holding the storage secret can delete — without it this throws
 * `purge_secret_missing` and the caller keeps the records (no bytes without a
 * reference). A provider without a home-made adapter throws
 * `unsupported_provider:<p>` (no byte path since A6b). Throws on the first
 * failure; `adapter.delete` tolerates 404.
 */
async function deleteSpaceFileBytes(spaceId: string, fileRec: SpaceIndexFileRecord): Promise<void> {
  if (!isClientSideProvider(fileRec.storageProvider)) {
    throw new Error(`unsupported_provider:${fileRec.storageProvider}`);
  }
  const adapter = buildSpaceDirectAdapterByProvider(spaceId, fileRec.folderId, fileRec.storageProvider);
  if (!adapter) throw new Error('purge_secret_missing');
  for (const key of purgeKeys(spaceId, fileRec)) await adapter.delete(key);
}

/** Entfernt eine Datei samt Tags und Versionen aus dem lokalen Index (Broadcast). */
async function removeSpaceFileFromIndex(spaceId: string, fileId: string): Promise<void> {
  // 5201e: which tags and versions go with the file is the core's.
  const parts = ask<{ tags: string; versions: string }>({ q: 'fileParts', spaceId, fileId });
  for (const id of JSON.parse(parts.tags) as string[]) await removeAndBroadcastSpaceRecord('fileTag', spaceId, id);
  for (const id of JSON.parse(parts.versions) as string[]) await removeAndBroadcastSpaceRecord('fileVersion', spaceId, id);
  await removeAndBroadcastSpaceRecord('file', spaceId, fileId);
}

export interface SpaceUploadCandidate {
  position: number;
  provider: string;
  storage_key: string;
  upload_url: string;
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
  await ready();
  void signingKey;
  void actor;
  // Auf einer BRÜCKE den Upload client-seitig seeden (kein Server): file_id/
  // storage_key/Kette aus den lokalen Geheimnis-Slots; der Direkt-Transfer
  // (uploadBlobToSpaceChain mit directCtx) überträgt Gerät→Speicher.
  const seeded = seedSpaceFolderUploadLocally(spaceId, folderId);
  if (seeded) return seeded;
  // 856: MITGLIED (kein Geheimnis) — die geheimnis-freien IDs lokal minten
  // (file_id/storage_key nach Server-Muster). KEINE Kandidaten-Kette: die kennt
  // das Mitglied nicht; die ONLINE Brücke löst sie beim Relay selbst auf
  // (uploadBlobToSpaceChain → relayUploadViaBridge, „Seeding läuft auf der
  // Brücke"). KEIN Server-Aufruf: POST /space-cloud-file/upload-url ist mit A6b
  // entfernt — ohne erreichbare Brücke gibt es die ehrliche NoBridgeOnline-Meldung.
  // 5201e: the target's shape (no chain, only the key) is the core's.
  return uploadTarget(spaceId, mintLocalSpaceFileId(), undefined, []);
}

/** 5201e: an upload target — on a bridge with its usable slots, on a member without a chain (the core's). */
function uploadTarget<T>(spaceId: string, fileId: string, versionId: string | undefined, slots: Array<{ position: number; provider: string }>): T {
  return JSON.parse(ask<string>({ q: 'uploadTarget', spaceId, fileId, versionId, slots: J(slots) }));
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
    /** 3642af: SHA-256 hex of the plain content (`spaceContentHash`). */
    content_hash: string;
    /** 1224b: tatsächlich verwendeter Provider aus der Chain (leer = Server-Fallback). */
    storage_provider?: string;
    /** 1226b: optionales Lösch-Kennzeichen — ISO-Datum oder leer. */
    deletable_after?: string | null;
  },
): Promise<SpaceCloudFile> {
  await ready();
  const storageProvider = args.storage_provider ?? '';
  // 524ck A6b-pre: direkt-fähiger Anbieter → der ganze Schreibweg ist client-
  // seitig (Bytes liefen direkt bzw. via Brücken-Relay), KEIN Server-Commit. Der
  // Server hält die Haus-Datei-Zeile nicht; Listen/Download lesen index-first/
  // direkt. onedrive bleibt server-seitig bis A6b. mls_epoch/folder_key_id werden
  // mitgeführt (im Gegensatz zur Nutzer-Wolke). Bewusst `isClientSideProvider`,
  // nicht die Plattform-Frage: ein Mitglied hat seine Bytes über die Brücke
  // geschoben und schreibt die Datei-Zeile trotzdem selbst (kein Server-Commit).
  if (isClientSideProvider(storageProvider)) {
    const file = newFile(spaceId, actor, new Date().toISOString(), storageProvider, args);
    mirrorSpaceFile(file);
    return file;
  }
  // A provider without a home-made adapter (onedrive …) has no byte path since
  // A6b — nothing can be stored there, and the server route this used to call
  // is gone (2961e). Same rule as the user cloud (cloud-api.ts).
  throw new Error(`unsupported_provider:${storageProvider}`);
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
  await ready();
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
  await ready();
  // 5201e: the stored tag (trimmed, its id `<file>:<tag>`; none when empty) is the core's.
  const entry = tagEntryOf(fileId, tag);
  if (!entry) throw new Error('addSpaceFileTag: empty tag');
  // 524a A6a: kein Server-POST mehr — Tag-Record nur lokal in den Haus-Wolke-
  // Index spiegeln + an die Mitglieder broadcasten (Haus-Sync, A5).
  saveAndBroadcastSpaceRecord('fileTag', stampSpaceIndex({
    spaceId, id: entry.id, updatedAt: '', fileId, tag: entry.tag,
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
  await ready();
  const entry = tagEntryOf(fileId, tag);
  if (!entry) throw new Error('removeSpaceFileTag: empty tag');
  // 524a A6a: kein Server-DELETE mehr — Tag-Record nur lokal entfernen + Lösch-
  // Notiz an die Mitglieder broadcasten (Haus-Sync, A5).
  await removeAndBroadcastSpaceRecord('fileTag', spaceId, entry.id);
  return spaceTagsForFile(spaceId, fileId);
}

/** 5201e: a tag as it is stored — trimmed, its record id — or `null` when empty (the core's). */
function tagEntryOf(fileId: string, tag: string): { id: string; tag: string } | null {
  return ask<{ id: string; tag: string } | null>({ q: 'tagEntry', fileId, tag });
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
  await ready();
  const { remove: toRemove, add: toAdd } = tagDiff(oldTags, newTags);

  let latest: string[] = [...oldTags];
  for (const tag of toRemove) {
    latest = await removeSpaceFileTag(signingKey, actor, spaceId, fileId, tag, delegation);
  }
  for (const tag of toAdd) {
    latest = await addSpaceFileTag(signingKey, actor, spaceId, fileId, tag, delegation);
  }
  return latest;
}

// ── 1226b/548l: Cross-Owner-Kopie Haus → Mitglied ─────────────────────────
//
// VORHER (1226b): Der Sender holte vom Server zwei Upload-URLs (Haus-Kopie +
// Patient-Kopie in der HAUS-Wolke) und commit-tete über den Server
// (/space-cloud-file/cross-owner/upload-urls + /commit). A6b (524cs) hat diese
// Endpunkte entfernt → 404.
//
// JETZT (Option A, CEO 548l): Die Patienten-Kopie wandert P2P in die EIGENE
// Wolke des Mitglieds (gehört ihm wirklich, bleibt nach Haus-Verlassen). Der
// ganze Weg lebt client-direkt in `cross-owner-delivery.ts` (Angebot → Annahme
// → Chunks → Bestätigung über den `space_sync_enc`-Envelope; Empfang +
// eigene-Wolke-Ablage über `storeIncomingCrossOwnerFile` in `cloud-api.ts`).
// Kein Server-Byte, kein Server-Index, lokale Outbox bei offline Empfänger.
// `getCrossOwnerUploadUrls` + `commitCrossOwnerFile` sind damit ersatzlos weg.

// ── 1226b/548f: Lösch-Anfrage-Flow — client-direkt über die Haus-Sync ────────
//
// A6b (524cs) hat die Server-Endpunkte (/space-cloud-file/delete-requests +
// /delete-request/:id/decide) entfernt. Der Lösch-Antrag ist jetzt ein ganz
// normaler Haus-Index-Record (kind 'fileDeleteRequest'): er wandert P2P über die
// Haus-Sync (space_sync_enc) wie Ordner/Dateien, mergt per LWW und überlebt
// Offline-Phasen lokal. Kein Byte und kein Index läuft über den Server.

/** Index-Record → API-Form (für die bestehende UI in SpaceCloudTab). */
function deleteRequestIndexToApi(r: SpaceIndexFileDeleteRequestRecord): SpaceCloudFileDeleteRequest {
  return {
    id: r.id,
    space_file_id: r.spaceFileId,
    owner_space_id: r.spaceId,
    requested_by_device_id: r.requestedByDeviceId,
    reason: r.reason,
    status: r.status,
    decided_by_device_id: r.decidedByDeviceId,
    decided_at: r.decidedAt,
    decided_reason: r.decidedReason,
    created_at: r.createdAt,
  };
}

/**
 * 548f: Ein Mitglied stellt einen Lösch-Antrag ans Absender-Haus (DSGVO). Der
 * Antrag entsteht client-seitig, wird lokal gespeichert und an die Haus-Mitglieder
 * gepusht. Voraussetzung: das Gerät ist (noch) Mitglied des Hauses, sonst geht der
 * Broadcast ins Leere (kein Server-Puffer — eiserne Regel).
 */
export function createSpaceCloudFileDeleteRequest(
  spaceId: string,
  spaceFileId: string,
  reason: string,
): { request_id: string } {
  // 3835ed: the requester is this device AS IT IS IN THAT HOUSE — the id the
  // write proof is signed with. A house joined with its own profile has
  // another id than the page; with the page's id every member's gate saw a
  // request of someone else and dropped it (it lay on the asking device only).
  const requestedByDeviceId = hausDeviceId(spaceId);
  if (!requestedByDeviceId) throw new Error('delete_request_no_identity');
  const requestId = crypto.randomUUID();
  saveAndBroadcastSpaceRecord('fileDeleteRequest', newDeleteRequest(spaceId, requestId, new Date().toISOString(), spaceFileId, requestedByDeviceId, reason), 'add');
  return { request_id: requestId };
}

/** 548f: Lösch-Anträge eines Hauses aus dem lokalen Index (Admin-Sicht). */
export function listSpaceCloudFileDeleteRequests(
  spaceId: string,
  status: 'pending' | 'all' = 'pending',
): SpaceCloudFileDeleteRequest[] {
  return deleteRequestsOf(spaceId, status === 'all');
}

/**
 * 548f: Admin entscheidet über einen Lösch-Antrag. Die Entscheidung ist ein neuer
 * LWW-Stempel desselben Records (bleibt als Audit erhalten). Bei `accept` löscht
 * das Haus seine eigene Kopie der Datei (samt Tags/Versionen) aus dem Index.
 */
export async function decideSpaceCloudFileDeleteRequest(
  actor: string,
  spaceId: string,
  requestId: string,
  decision: 'accept' | 'reject',
  reason: string,
): Promise<{ decision: string; status: string }> {
  await ready();
  // 5201e: the decision (a request of this house; its status; on accept the
  // file whose bytes go first, then out of the index) is the core's.
  const plan = ask<{ status: 'accepted' | 'rejected'; purge: string | null; remove: string | null } | null>({ q: 'decidePlan', spaceId, requestId: J(requestId), accept: decision === 'accept' });
  const rec = readSpaceRecord<SpaceIndexFileDeleteRequestRecord>('fileDeleteRequest', requestId);
  if (!plan || !rec) {
    throw new Error('decideSpaceCloudFileDeleteRequest: request_not_found');
  }
  // 2912w: accept deletes the bytes FIRST. On a device without the house
  // storage this throws (`purge_secret_missing`) before anything is written —
  // the request stays open and the file stays, instead of a „deleted" record
  // over bytes that still lie at the provider.
  const fileRec = plan.purge === null ? null : readSpaceRecord<SpaceIndexFileRecord>('file', JSON.parse(plan.purge));
  if (fileRec) await deleteSpaceFileBytes(spaceId, fileRec);
  saveAndBroadcastSpaceRecord('fileDeleteRequest', stampSpaceIndex(decidedRequest(rec, decision === 'accept', actor, new Date().toISOString(), reason)));
  if (plan.remove !== null) {
    await removeSpaceFileFromIndex(spaceId, JSON.parse(plan.remove));
  }
  return { decision, status: plan.status };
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



/**
 * Bindet einen „eigener PC"-Ketten-Eintrag an genau den PC, auf dem er
 * eingerichtet wurde — gleiche Regel wie die Nutzer-Wolke
 * (`resolveDesktopSlotBinding`). Eine andere Brücke, die die Kette bloß
 * umsortiert, darf die Bindung nicht auf sich umbiegen; sonst schriebe sie in
 * ihren EIGENEN Ordner und die Haus-Dateien lägen über mehrere Platten verstreut.
 */
function withSpaceDesktopSlotBinding(
  provider: string,
  config: Record<string, unknown> | undefined,
  spaceId: string,
  folderId: string,
): Record<string, unknown> | undefined {
  if (provider !== 'aregoland-desktop') return config;
  // 5201e: the binding (the one it brings, else the folder's, else — in the
  // desktop shell — this device) is the core's.
  const t = ask<string | null>({ q: 'desktopBinding', spaceId, folderId, provider, config: J(config), me: myDeviceId(spaceId), desktopShell: isDesktopShell() });
  return t === null ? undefined : JSON.parse(t);
}

export async function getSpaceFolderProviderChain(
  actor: string,
  spaceId: string,
  folderId: string,
): Promise<SpaceFolderProviderChainResponse> {
  await ready();
  void actor;
  // A6b: Die Haus-Provider-Kette lebt client-seitig im Brücken-Geheimnis-Store
  // (space-cloud-folder-secret-sync) — non-secret Config + Secrets liegen lokal,
  // P2P an die Brücken verteilt. Der frühere Server-Endpoint ist gedroppt.
  return chainOf(spaceId, folderId, isDesktopShell());
}

export async function setSpaceFolderProviderChain(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  providers: Array<{ provider: string; config?: Record<string, unknown> }>,
  delegation?: DelegationGrant | null,
): Promise<SpaceFolderProviderChainResponse> {
  await ready();
  void signingKey;
  // 2949r: only a bridge sets the chain — the founder (any of his devices) or a
  // holder of a manage grant. Receivers refuse anyone else's secrets anyway.
  if (!ask<boolean>({ q: 'chainAllowed', delegation: !!delegation, founder: !!delegation || isSpaceFounderDevice(spaceId, actor) })) throw new Error('chain_not_allowed');
  // A6b (524cs): rein client-seitig — KEIN Server-Posting mehr (PUT /space-cloud-
  // folder/:id/providers ist gedroppt). Positionen aus dem Eingabe-Array-Index.
  // „Eigener PC"-Einträge tragen ihre Geräte-Bindung schon in der Eingabe, damit
  // sie auch im Geheimnis-Slot (unten) landet.
  const bound = providers.map((p) => ({
    provider: p.provider,
    config: withSpaceDesktopSlotBinding(p.provider, p.config, spaceId, folderId),
  }));
  const result = chainResult(spaceId, folderId, bound, isDesktopShell());
  // Die Anbieter-Geheimnisse client-seitig auf den Brücken-Geräten halten.
  // (1) SYNCHRON lokal ablegen + weggefallene Slots prunen (Store geschrieben,
  //     bevor wir zurückkehren — das Wiring liest kein stale Geheimnis).
  // (2) BEST-EFFORT an die übrigen Brücken (Gründer + CAP_MANAGE-Verwalter) verteilen.
  // NIE zum Server (eiserne Regel).
  // The local store IS the chain (there is no other copy on this device): if it
  // could not be written, the save failed and the caller says so — it used to
  // report success while nothing lay here. Distribution stays best-effort (a
  // bridge that misses it catches up), but a failure is no longer swallowed.
  const capture = captureSpaceProviderChainSecretsLocal({
    spaceId,
    folderId,
    inputProviders: bound,
    resultProviders: result.providers,
  });
  if (capture.notStored.length > 0) throw new SpaceProviderSecretStoreError();
  void distributeSpaceProviderChainSecrets(capture, spaceId, actor).catch((err) => {
    console.warn('[space-cloud] Verteilung der Speicher-Kette an die Brücken fehlgeschlagen', err);
  });
  return result;
}

/** The provider chain (with its secrets) could not be stored on this device. */
export class SpaceProviderSecretStoreError extends Error {
  constructor() {
    super('space_provider_secret_not_stored');
    this.name = 'SpaceProviderSecretStoreError';
  }
}

// ── 1224b: Upload mit Chain-Fallback (Haus-Wolke) ──────────────────────────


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
/** 3301 (H1): this device's id in that Haus (its Haus identity). */
function myDeviceId(spaceId: string): string {
  return hausDeviceId(spaceId) ?? '';
}

function buildSpaceDirectAdapter(
  spaceId: string,
  folderId: string,
  position: number,
  provider: string,
): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  // Der Slot an dieser Position muss WIRKLICH diesen Anbieter führen — sonst
  // bauten wir einen Adapter aus fremder Config (bei config-freien Anbietern wie
  // „eigener PC" fällt das nicht auf, und die Bytes lägen woanders als behauptet).
  // 3764j: a subfolder writes with its top folder's chain (card 10.5).
  // 5201d: which slot this device serves (the top folder's chain, a slot of
  // this provider, its full config, the „own PC" binding) is one core rule
  // with the relay's bridge (`bridgeSlotConfig`).
  const fullConfig = bridgeSlotConfig(spaceId, folderId, position, provider);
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
export function buildSpaceDirectAdapterByProvider(
  spaceId: string,
  folderId: string,
  provider: string,
): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  folderId = spaceChainFolderId(spaceId, folderId); // 3764j: the top folder's chain
  // This device's slots of the chain with this provider, in store order (part `houseRelay`).
  const slots = JSON.parse(askRelay<string>({ q: 'slots', spaceId, folderId, provider: J(provider), anyProvider: false, sorted: false })) as Array<{ position: number }>;
  for (const r of slots) {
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
  return ask<string>({ q: 'storageKey', spaceId, fileId });
}
function spaceCloudVersionStorageKey(spaceId: string, fileId: string, versionId: string): string {
  return ask<string>({ q: 'storageKey', spaceId, fileId, versionId });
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
  folderId = spaceChainFolderId(spaceId, folderId); // 3764j: the top folder's chain
  // This device's slots of the chain by position (part `houseRelay`), the usable ones.
  const usable = (JSON.parse(askRelay<string>({ q: 'slots', spaceId, folderId, anyProvider: true, sorted: true })) as Array<{ position: number; provider: string }>)
    .filter((r) => isDirectTransferSupported(r.provider)
      && buildSpaceDirectAdapter(spaceId, folderId, r.position, r.provider) != null);
  if (!usable.length) return null;
  return uploadTarget(spaceId, mintLocalSpaceFileId(), undefined, usable.map((r) => ({ position: r.position, provider: r.provider })));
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
  return uploadTarget(spaceId, fileId, mintLocalSpaceVersionId(), [{ position: 0, provider: fileRec.storageProvider }]);
}

export async function uploadBlobToSpaceChain(
  candidates: SpaceUploadCandidate[],
  blob: Blob,
  contentType: string,
  // 524bv: Haus-Ordner-Kontext für den Direkt-Transfer. Vorhanden + dieses Gerät
  // ist eine Brücke → direkt Gerät→Speicher (kein Server-Byte-Proxy); sonst
  // graceful Fallback auf den heutigen Server-/Bridge-Weg.
  // 524bx: `requesterDeviceId` ist das Mitglied, FÜR das die Brücke überträgt
  // (vom Mitglied→Brücke-Relay 524ca gesetzt). Fehlt es → eigene Operation der
  // Brücke (self). Vor dem Direkt-Upload prüft die Brücke die Raum-Rechte.
  directCtx?: { spaceId: string; folderId: string; requesterDeviceId?: string },
): Promise<{ provider: string; storage_key: string }> {
  await ready();
  if (!candidates.length) throw new Error('space upload chain leer');
  // 524ca/856: Mitglied-Pfad. Ist dieses Gerät KEINE Brücke (kein Geheimnis für
  // irgendeinen Kandidaten), aber ein Haus-Ordner-Kontext liegt vor, dann die Bytes
  // über eine ONLINE Brücke relayen (Mitglied↔Brücke↔Speicher). Das Mitglied gibt
  // nur den client-gemünzten Ziel-`storage_key` mit; die Brücke löst die Provider-
  // Kette des Ordners SELBST auf. Fehler propagieren als EHRLICHE Meldung — den
  // Server-Byte-Proxy gibt es seit A6b nicht mehr (kein stiller Fallback ins Leere):
  //   - denied         → RoomCloudAccessDeniedError (Rechte-Gate greift hart).
  //   - keine Brücke    → NoBridgeOnlineError (UI: spaceCloud.noBridgeOnline).
  //   - kein Anbieter   → NoStorageProviderError (UI: spaceCloud.noProvider, 5728).
  if (directCtx) {
    const amBridge = candidates.some(
      (c) => (buildSpaceDirectAdapter(directCtx.spaceId, directCtx.folderId, c.position, c.provider)
        ?? buildSpaceDirectAdapterByProvider(directCtx.spaceId, directCtx.folderId, c.provider)) != null,
    );
    if (!amBridge) {
      const storageKey = candidates.find((c) => c.storage_key)?.storage_key ?? '';
      return await relayUploadViaBridge({
        spaceId: directCtx.spaceId,
        folderId: directCtx.folderId,
        storageKey,
        blob,
        contentType,
        // 5728: a founder device holds the house chain itself; without a usable
        // slot here the folder has no provider, and the founder being online is
        // not the problem („no bridge online" would mislead).
        selfBridgeWithoutProvider: isSpaceFounderDevice(directCtx.spaceId, myDeviceId(directCtx.spaceId)),
      });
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
      // Position zuerst; findet sie den Anbieter nicht (der Versions-Upload
      // schätzt sie auf 0), über den Anbieter suchen.
      const adapter = buildSpaceDirectAdapter(directCtx.spaceId, directCtx.folderId, candidate.position, candidate.provider)
        ?? buildSpaceDirectAdapterByProvider(directCtx.spaceId, directCtx.folderId, candidate.provider);
      if (adapter) {
        try {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          await uploadFile(adapter, candidate.storage_key, bytes, {
            contentType,
            rateBytesPerSec: getUploadRateLimitBytesPerSec(),
            transferId: candidate.storage_key,
            kind: 'community',
          });
          return { provider: candidate.provider, storage_key: candidate.storage_key };
        } catch (err) {
          // 5201e: only a full storage moves on (the core's); else this candidate's server way.
          const adapterError = err instanceof StorageAdapterError;
          if (ask<string>({ q: 'uploadNext', stage: 'direct', adapterError, status: adapterError ? (err.status ?? 0) : 0 }) === 'next') {
            console.warn(`[SpaceCloud-524bv] Direkt-Provider ${candidate.provider} voll (HTTP ${(err as StorageAdapterError).status}) — nächster Kandidat`);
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
      const res = await fetch(candidate.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: blob,
      });
      const next = ask<string>({ q: 'uploadNext', stage: 'put', ok: res.ok, status: res.status });
      if (next === 'done') {
        return { provider: candidate.provider, storage_key: candidate.storage_key };
      }
      if (next === 'next') {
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
 * 1228a / 4350g: the plaintext of a house-cloud file — the one way to load it,
 * for the screen (download, thumbnail) and for a sister device that rebuilds a
 * cross-owner copy its author left in the send box. A bridge device loads
 * straight from the storage (524bv); a member relays the bytes over an ONLINE
 * bridge (524ca/856, errors as honest messages: „sehen" refused →
 * `RoomCloudAccessDeniedError`, no bridge → `NoBridgeOnlineError`); there is no
 * server download any more (A6b). Which decryption applies decides
 * `space-cloud-crypto.ts` from the file row's markers (418g).
 */
export async function loadSpaceFilePlain(spaceId: string, file: SpaceCloudFile): Promise<Blob> {
  let raw = await fetchSpaceCloudBlobDirect(
    spaceId, file.folder_id, file.storage_provider, file.storage_key,
    'application/octet-stream', { size: file.size_bytes },
  );
  if (!raw && isClientSideProvider(file.storage_provider)) {
    raw = await relayDownloadViaBridge({
      spaceId, folderId: file.folder_id, provider: file.storage_provider,
      storageKey: file.storage_key, mimeType: 'application/octet-stream', size: file.size_bytes,
    });
  }
  if (!raw) throw new NoBridgeOnlineError();
  return decryptSpaceFileBlob({
    spaceId,
    folderId: file.folder_id,
    fileId: file.id,
    folderKeyId: file.folder_key_id ?? null,
    mlsEpoch: file.mls_epoch ?? null,
    contentHash: file.content_hash ?? null,
    mimeType: file.mime_type,
    raw,
  });
}

/** 4350g: one file of a folder from the house-cloud index (outside the trash), or `null`. */
export function spaceFileIn(spaceId: string, folderId: string, fileId: string): SpaceCloudFile | null {
  return filesIn(spaceId, folderId).find((f) => f.id === fileId) ?? null;
}

/**
 * 524bv: Direkt-Download Brücke←Speicher (kein Server-Byte-Proxy), wenn dieses
 * Gerät eine Brücke ist (Geheimnis lokal) und der Anbieter direkt-fähig ist.
 * Liefert den verschlüsselten Blob oder `null` — dann nimmt der Aufrufer das
 * Mitglied→Brücke-Relay (`relayDownloadViaBridge`); ohne erreichbare Brücke die
 * ehrliche NoBridgeOnline-Meldung (856: der Server-Download-Weg ist mit A6b weg).
 * Spiegel von `cloud-api.ts.fetchFolderBlobDirect`.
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
  await ready();
  // 524bx: Brücken-Durchsetzung — Raum-Recht „sehen" des Anfragenden prüfen, BEVOR
  // gelesen wird. Bei Verweigerung hart werfen (kein null-Rückfall auf den
  // Server-Weg, der das Gate umginge). self/Brücke/raumlos = erlaubt.
  const access = evaluateRoomCloudAccess(spaceId, folderId, 'see', opts?.requesterDeviceId);
  if (!access.allowed) throw new RoomCloudAccessDeniedError('see', access.roomId);
  const adapter = buildSpaceDirectAdapterByProvider(spaceId, folderId, provider);
  if (!adapter) return null;
  try {
    const bytes = await downloadFile(adapter, storageKey, {
      size: opts?.size,
      signal: opts?.signal,
      rateBytesPerSec: getDownloadRateLimitBytesPerSec(),
      kind: 'community',
    });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer as ArrayBuffer], { type: mimeType });
  } catch (err) {
    console.warn(`[SpaceCloud-524bv] Direkt-Download ${provider} fehlgeschlagen, Relay-Fallback:`, err);
    return null;
  }
}

// 856: Der Server-Download-Weg (`SpaceDownloadDescriptor`/`getSpaceDownloadDescriptor`/
// `getSpaceDownloadUrl` → GET /space-cloud-file/download-url) ist ersatzlos entfernt —
// der Endpoint fiel mit A6b. Download läuft direkt (Brücke) bzw. über das Mitglied→
// Brücke-Relay (`relayDownloadViaBridge`); ohne Brücke die ehrliche NoBridgeOnline-Meldung.

export async function deleteSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  await ready();
  // 524ck A6b-pre: Soft-Delete (Papierkorb) ist reine Metadaten — index-only,
  // kein Server (A6a-Muster). Die Bytes bleiben beim Anbieter, bis purgeSpaceFile
  // sie entfernt. Rechte-Durchsetzung für Mitglieder sitzt an der Brücke (524bx);
  // der Haus-Index ist geteilt (wie Tags/Settings seit A6a).
  patchSpaceFileIndex(fileId, { deletedAt: new Date().toISOString() });
}

// ── 1242: Papierkorb (Card 10.16) ──────────────────────────────────────────

export async function listSpaceTrashFiles(signingKey: SigningKey, actor: string, spaceId: string): Promise<SpaceCloudFile[]> {
  await ready();
  // 524a A5: index-first — Papierkorb = Dateien mit gesetztem `deletedAt`.
  return trashOf(spaceId);
}

export async function restoreSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  await ready();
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
  await ready();
  const fileRec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!fileRec) throw new Error('file_not_found');
  // 524ck A6b-pre / 2912w: the bytes (current content + every archived version)
  // at the provider first, then the index — the same step as a folder delete and
  // an accepted delete request ({@link deleteSpaceFileBytes}).
  await deleteSpaceFileBytes(spaceId, fileRec);
  await removeSpaceFileFromIndex(spaceId, fileId);
}

export async function emptySpaceTrash(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  delegation?: DelegationGrant | null,
): Promise<{ purged: number }> {
  await ready();
  // 524ck A6b-pre: jede Papierkorb-Datei einzeln endgültig löschen — purgeSpaceFile
  // entscheidet je Anbieter direkt (Bytes selbst löschen, nur Brücke) vs. Server
  // (onedrive). Auf einem Mitglied ohne Geheimnis wirft purge → die Datei bleibt
  // (kein verwaister Byte-Müll), ein Brücken-Gerät leert sie später.
  // 5201e: which files lie in the trash is the core's.
  const trashed = JSON.parse(ask<string>({ q: 'trashIds', spaceId })) as string[];
  let purged = 0;
  for (const id of trashed) {
    try { await purgeSpaceFile(signingKey, actor, spaceId, id, delegation); purged++; }
    catch (err) { console.warn('[SpaceCloud-524ck] emptySpaceTrash purge fehlgeschlagen:', err); }
  }
  return { purged };
}

// ── 1243: Versionierung Haus-Wolke (Card 10.17) ─────────────────────────────

export async function getSpaceCloudSettings(
  actor: string,
  spaceId: string,
): Promise<SpaceCloudSettings> {
  await ready();
  // 524a A6a: index-only (Singleton-Record id = spaceId). Ohne lokalen Record
  // gilt der Default „alles behalten"; der Record entsteht beim ersten Setzen.
  return settingsOf(spaceId);
}

export async function setSpaceCloudSettings(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  mode: SpaceRetentionMode,
  value: number | null,
): Promise<SpaceCloudSettings> {
  await ready();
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
  await ready();
  // 524a A5: index-first, sofern die Datei im Index liegt. Die Aufbewahrungs-
  // Auflösung (Datei-Override sonst Haus-Default) rechnet der Client lokal.
  // The server list this fell back to is gone (2961e) — a file the index does
  // not know has no versions anywhere.
  const out = fileVersionsOf(spaceId, fileId);
  if (!out) throw new Error('file_not_found');
  return out;
}

export async function getSpaceFileVersionUploadUrl(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  mimeType: string,
): Promise<SpaceVersionUploadUrlResponse> {
  await ready();
  void signingKey;
  void actor;
  void mimeType;
  // Direkt-seedbare Datei → version_id + Versions-storage_key lokal minten (kein
  // Server-Aufruf), nur auf einer Brücke.
  const seeded = seedSpaceFileVersionUploadLocally(spaceId, fileId);
  if (seeded) return seeded;
  // 856: MITGLIED (kein Geheimnis) — version_id + Versions-storage_key lokal minten
  // (geheimnis-frei). KEINE Kandidaten-Kette: die ONLINE Brücke löst sie beim Relay
  // auf. KEIN Server (POST /space-cloud-file/:id/versions/upload-url ist mit A6b
  // entfernt) — ohne erreichbare Brücke gibt es die ehrliche NoBridgeOnline-Meldung.
  return uploadTarget(spaceId, fileId, mintLocalSpaceVersionId(), []);
}

/**
 * Does any OTHER index record still point at these bytes? Two devices archiving
 * the same current state at once (concurrent commit/restore) leave two version
 * records with one `storageKey`; deleting one of them used to delete the bytes
 * the other — or the current file — still needs.
 */
function isSpaceStorageKeyReferenced(
  spaceId: string,
  storageKey: string,
  except: { fileId?: string; versionId?: string },
): boolean {
  return ask<boolean>({ q: 'referenced', spaceId, storageKey: J(storageKey), exceptFileId: J(except.fileId), exceptVersionId: J(except.versionId) });
}

/** Is this file's current state already archived as one of its versions? */
function isArchivedAlready(spaceId: string, fileId: string, storageKey: string): boolean {
  return ask<boolean>({ q: 'archived', spaceId, fileId: J(fileId), storageKey: J(storageKey) });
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
    /** 3642af: SHA-256 hex of the new version's plain content. */
    content_hash: string;
  },
): Promise<SpaceCloudFile> {
  await ready();
  const storageProvider = args.storage_provider ?? '';
  // 524ck A6b-pre: direkt-fähiger Anbieter → den bisherigen Aktuell-Stand lokal
  // als alte Version archivieren (Versions-ID lokal minten — der Server tat das
  // bisher) und die Datei auf den neuen Inhalt patchen. Kein Server-Commit.
  if (isClientSideProvider(storageProvider)) {
    const prev = readSpaceRecord<SpaceIndexFileRecord>('file', args.file_id);
    // 5201e: whether the current state is archived first is the core's.
    if (prev && ask<boolean>({ q: 'commitArchives', spaceId, fileId: args.file_id, storageKey: J(args.storage_key) })) {
      saveAndBroadcastSpaceRecord('fileVersion', stampSpaceIndex(archiveRecord(spaceId, mintLocalSpaceVersionId(), args.file_id, prev, new Date().toISOString())), 'add');
    }
    patchSpaceFileIndex(args.file_id, {
      storageKey: args.storage_key,
      storageProvider,
      mimeType: args.mime_type,
      sizeBytes: args.size_bytes,
      contentAt: new Date().toISOString(),
      mlsEpoch: args.mls_epoch ?? null,
      folderKeyId: args.folder_key_id ?? null,
      contentHash: args.content_hash,
    });
    const updated = readSpaceRecord<SpaceIndexFileRecord>('file', args.file_id);
    if (!updated) throw new Error('file_not_found');
    return indexToSpaceFile(updated, spaceTagsForFile(spaceId, args.file_id));
  }
  // A provider without a home-made adapter (onedrive …) has no byte path since
  // A6b — nothing can be stored there, and the server route this used to call
  // is gone (2961e). Same rule as the user cloud (cloud-api.ts).
  throw new Error(`unsupported_provider:${storageProvider}`);
}

export async function restoreSpaceFileVersion(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  versionId: string,
  delegation?: DelegationGrant | null,
): Promise<SpaceCloudFile> {
  await ready();
  // 524ck A6b-pre: direkt-fähige Datei → lokal wiederherstellen. Der bisherige
  // Aktuell-Stand wird als alte Version archiviert, die gewählte Version wird
  // Aktuell-Stand (und verlässt die Versionsliste). Kein Server-Aufruf.
  const fileRecDirect = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!fileRecDirect) throw new Error('file_not_found');
  if (isClientSideProvider(fileRecDirect.storageProvider)) {
    // 5201e: whether the current state is archived first and the file's new
    // content (the version's; a version from before 3642af has no hash — the
    // restored body is then bound again on its next read) are the core's.
    const plan = ask<{ archive: boolean; patch: string } | null>({ q: 'restorePlan', spaceId, fileId: J(fileId), versionId: J(versionId) });
    if (plan) {
      if (plan.archive) saveAndBroadcastSpaceRecord('fileVersion', stampSpaceIndex(archiveRecord(spaceId, mintLocalSpaceVersionId(), fileId, fileRecDirect, new Date().toISOString())), 'add');
      patchSpaceFileIndex(fileId, JSON.parse(plan.patch) as Partial<SpaceIndexFileRecord>);
      await removeAndBroadcastSpaceRecord('fileVersion', spaceId, versionId);
    }
    const updated = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
    if (!updated) throw new Error('file_not_found');
    return indexToSpaceFile(updated, spaceTagsForFile(spaceId, fileId));
  }
  const storageProvider = fileRecDirect.storageProvider;
  // A provider without a home-made adapter (onedrive …) has no byte path since
  // A6b — nothing can be stored there, and the server route this used to call
  // is gone (2961e). Same rule as the user cloud (cloud-api.ts).
  throw new Error(`unsupported_provider:${storageProvider}`);
}

export async function deleteSpaceFileVersion(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  versionId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  await ready();
  // 524ck A6b-pre: direkt-fähige alte Version → die Bytes selbst beim Anbieter
  // löschen (nur Brücke) statt über den Server-Proxy, dann den Index-Record
  // entfernen. Ohne Geheimnis (Mitglied) NICHT entfernen — ehrlicher Fehler,
  // ein Brücken-Gerät räumt.
  const versionRec = readSpaceRecord<SpaceIndexFileVersionRecord>('fileVersion', versionId);
  if (!versionRec) throw new Error('version_not_found');
  if (isClientSideProvider(versionRec.storageProvider)) {
    const fileRec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
    const adapter = fileRec
      ? buildSpaceDirectAdapterByProvider(spaceId, fileRec.folderId, versionRec.storageProvider)
      : null;
    if (!adapter) throw new Error('delete_version_secret_missing');
    // Bytes only when no other record still points at them (then only the
    // index record goes).
    if (!isSpaceStorageKeyReferenced(spaceId, versionRec.storageKey, { versionId })) {
      await adapter.delete(versionRec.storageKey);
    }
    await removeAndBroadcastSpaceRecord('fileVersion', spaceId, versionId);
    return;
  }
  const storageProvider = versionRec.storageProvider;
  // A provider without a home-made adapter (onedrive …) has no byte path since
  // A6b — nothing can be stored there, and the server route this used to call
  // is gone (2961e). Same rule as the user cloud (cloud-api.ts).
  throw new Error(`unsupported_provider:${storageProvider}`);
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
  await ready();
  // 524ck A6b-pre: Per-Datei-Retention ist reine Metadaten — index-only.
  patchSpaceFileIndex(fileId, { retentionMode: mode, retentionValue: value });
  const rec = readSpaceRecord<SpaceIndexFileRecord>('file', fileId);
  if (!rec) throw new Error('file_not_found');
  return indexToSpaceFile(rec, spaceTagsForFile(spaceId, fileId));
}

// ── Ordner-Schlüssel + Delegations-Nachweise: KEINE Server-Ablage mehr ───────
// Die früheren blinden Blob-Ablagen (`space_cloud_folder_keys` /
// `space_cloud_delegations`, POST/GET /space-cloud-folder-key +
// /space-cloud-delegation) sind ausgebaut — sie waren ein Schlüssel-Vorrat auf
// dem Server und rieben sich mit der eisernen Regel („auch nicht
// verschlüsselt"). Verteilung läuft rein P2P über die Haus-Sync; der Catch-up
// nach Offline-Phase / Neuinstallation ist eine P2P-Anfrage an die Verteiler
// (`requestSpaceCloudFolderKeys` / `requestSpaceCloudDelegation` in den
// Sync-Modulen, Muster wie die Anbieter-Geheimnisse 524bw).

/** 3835ct: the house cloud's API rules, one by one (the vectors `house-api.json` are written through these). */
export const apiRules = {
  folderView: indexToSpaceFolder,
  fileView: indexToSpaceFile,
  versionView: indexToSpaceVersion,
  folderRecord: spaceFolderToIndex,
  fileRecord: spaceFileToIndex,
  newFolder,
  newFile,
  folders: foldersUnder,
  files: filesIn,
  trash: trashOf,
  tags: spaceTagsForFile,
  tagDiff,
  createOk: createFolderOk,
  moveCheck: moveFolderCheck,
  subtree: folderSubtree,
  subtreeFiles,
  keepUp: keepHolders,
  purgeKeys,
  referenced: isSpaceStorageKeyReferenced,
  archived: isArchivedAlready,
  archiveRecord,
  contentHashOk,
  newDeleteRequest,
  decided: decidedRequest,
  deleteRequests: deleteRequestsOf,
  chain: chainOf,
  chainResult,
  desktopConfigs: desktopSlotConfigs,
  settings: settingsOf,
  versions: fileVersionsOf,
  storageKey: (spaceId: string, fileId: string, versionId?: string): string =>
    (versionId === undefined ? spaceCloudStorageKey(spaceId, fileId) : spaceCloudVersionStorageKey(spaceId, fileId, versionId)),
};
