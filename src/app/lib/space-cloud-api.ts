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

export async function listSpaceFolders(actor: string, spaceId: string, parentFolderId: string | null): Promise<SpaceCloudFolder[]> {
  const params = new URLSearchParams({ space_id: spaceId });
  if (parentFolderId) params.set('parent', parentFolderId);
  const res = await fetch(`${BASE}/space-cloud-folder?${params.toString()}`, {
    headers: { 'x-aregoland-id': actor },
  });
  const data = await jsonOrThrow(res, 'listSpaceFolders') as { folders?: SpaceCloudFolder[] };
  const raw = Array.isArray(data.folders) ? data.folders : [];
  // 366e: Namen entschlüsseln + client-seitig sortieren (Server `ORDER BY name`
  // ist auf Ciphertext bedeutungslos).
  const decrypted = await Promise.all(raw.map((f) => decryptSpaceFolderName(spaceId, f)));
  return sortByName(decrypted);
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
  const timestamp = Date.now();
  const canonical = `space-cloud-file-list|${spaceId}|${folderId}|${actor}|${timestamp}`;
  const params = await signedGetParams(signingKey, canonical, {
    space_id: spaceId, folder_id: folderId, timestamp: String(timestamp),
  });
  const trimmedTag = (tagFilter ?? '').trim();
  if (trimmedTag) params.set('tag', trimmedTag);
  const res = await fetch(`${BASE}/space-cloud-file?${params.toString()}`, {
    headers: { 'x-aregoland-id': actor },
  });
  const data = await jsonOrThrow(res, 'listSpaceFiles') as { files?: SpaceCloudFile[] };
  const raw = Array.isArray(data.files) ? data.files : [];
  return Promise.all(raw.map((f) => decryptSpaceFileName(spaceId, f))); // 366e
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
  return decryptSpaceFolderName(spaceId, data.folder);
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
  return decryptSpaceFolderName(spaceId, data.folder);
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
  const timestamp = Date.now();
  const epochCanon = args.mls_epoch == null ? '' : String(args.mls_epoch);
  const folderKeyCanon = args.folder_key_id ?? '';
  const providerCanon = args.storage_provider ?? '';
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
  return decryptSpaceFileName(spaceId, data.file);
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
  const timestamp = Date.now();
  const value = deletableAfter ?? '';
  const canonical = `space-cloud-file-deletable-after|${spaceId}|${fileId}|${actor}|${value}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/deletable-after`,
    {
      method: 'PATCH',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        updated_by: actor,
        deletable_after: value || null,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  const data = await jsonOrThrow(res, 'setSpaceFileDeletableAfter') as { file: SpaceCloudFile };
  return data.file;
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
  const timestamp = Date.now();
  const canonical = `space-cloud-file-tag-add|${spaceId}|${fileId}|${actor}|${trimmed}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/tag`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        tagged_by: actor,
        tag: trimmed,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  const data = await jsonOrThrow(res, 'addSpaceFileTag') as { tags?: string[] };
  return Array.isArray(data.tags) ? data.tags : [];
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
  const timestamp = Date.now();
  const canonical = `space-cloud-file-tag-remove|${spaceId}|${fileId}|${actor}|${trimmed}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/tag/${encodeURIComponent(trimmed)}`,
    {
      method: 'DELETE',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        tagged_by: actor,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  const data = await jsonOrThrow(res, 'removeSpaceFileTag') as { tags?: string[] };
  return Array.isArray(data.tags) ? data.tags : [];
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
  return {
    ...data,
    space_file: await decryptSpaceFileName(args.space_id, data.space_file),
  };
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
  return await jsonOrThrow(res, 'setSpaceFolderProviderChain') as SpaceFolderProviderChainResponse;
}

// ── 1224b: Upload mit Chain-Fallback (Haus-Wolke) ──────────────────────────

function isProviderFullStatusSpace(status: number): boolean {
  return status === 507 || status === 413;
}

export async function uploadBlobToSpaceChain(
  candidates: SpaceUploadCandidate[],
  blob: Blob,
  contentType: string,
  crossDevice?: CrossDeviceBridgeContext,
): Promise<{ provider: string; storage_key: string }> {
  if (!candidates.length) throw new Error('space upload chain leer');
  let lastErr: unknown = null;
  for (const candidate of candidates) {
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
  const timestamp = Date.now();
  const canonical = `space-cloud-file-delete|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      deleted_by: actor,
      signature, timestamp,
      ...(delegation ? { delegation } : {}),
    }),
  });
  await jsonOrThrow(res, 'deleteSpaceFile');
}

// ── 1242: Papierkorb (Card 10.16) ──────────────────────────────────────────

export async function listSpaceTrashFiles(signingKey: SigningKey, actor: string, spaceId: string): Promise<SpaceCloudFile[]> {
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
  return data.files ?? [];
}

export async function restoreSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-restore|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/restore`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      restored_by: actor,
      signature, timestamp,
      ...(delegation ? { delegation } : {}),
    }),
  });
  await jsonOrThrow(res, 'restoreSpaceFile');
}

export async function purgeSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
  delegation?: DelegationGrant | null,
): Promise<void> {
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
}

export async function emptySpaceTrash(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  delegation?: DelegationGrant | null,
): Promise<{ purged: number }> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-trash-empty|${spaceId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/trash/empty`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      purged_by: actor,
      signature, timestamp,
      ...(delegation ? { delegation } : {}),
    }),
  });
  const data = await jsonOrThrow(res, 'emptySpaceTrash') as { purged?: number };
  return { purged: Number(data.purged) || 0 };
}

// ── 1243: Versionierung Haus-Wolke (Card 10.17) ─────────────────────────────

export async function getSpaceCloudSettings(
  actor: string,
  spaceId: string,
): Promise<SpaceCloudSettings> {
  const res = await fetch(
    `${BASE}/space-cloud-settings?space_id=${encodeURIComponent(spaceId)}`,
    { headers: { 'x-aregoland-id': actor } },
  );
  const data = await jsonOrThrow(res, 'getSpaceCloudSettings') as Partial<SpaceCloudSettings>;
  return {
    default_retention_mode: (data.default_retention_mode as SpaceRetentionMode) || 'all',
    default_retention_value: data.default_retention_value ?? null,
  };
}

export async function setSpaceCloudSettings(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  mode: SpaceRetentionMode,
  value: number | null,
): Promise<SpaceCloudSettings> {
  const timestamp = Date.now();
  const canonical = `space-cloud-settings|${spaceId}|${actor}|${mode}|${value ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-settings`, {
    method: 'PUT',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      updated_by: actor,
      default_retention_mode: mode,
      default_retention_value: value,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'setSpaceCloudSettings') as SpaceCloudSettings;
  return {
    default_retention_mode: data.default_retention_mode,
    default_retention_value: data.default_retention_value ?? null,
  };
}

export async function getSpaceFileVersions(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
): Promise<SpaceFileVersionsResponse> {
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
  const timestamp = Date.now();
  const epochCanon = args.mls_epoch == null ? '' : String(args.mls_epoch);
  const folderKeyCanon = args.folder_key_id ?? '';
  const providerCanon = args.storage_provider ?? '';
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
  const timestamp = Date.now();
  const canonical = `space-cloud-file-retention|${spaceId}|${fileId}|${actor}|${mode ?? ''}|${value ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-file/${encodeURIComponent(fileId)}/retention`,
    {
      method: 'PUT',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        updated_by: actor,
        retention_mode: mode,
        retention_value: value,
        signature, timestamp,
        ...(delegation ? { delegation } : {}),
      }),
    },
  );
  const data = await jsonOrThrow(res, 'setSpaceFileRetention') as { file: SpaceCloudFile };
  return data.file;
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
