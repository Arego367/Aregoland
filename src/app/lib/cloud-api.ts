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
import { encryptCloudName, decryptCloudName, encryptCloudUrl, decryptCloudUrl } from '@/app/lib/cloud-crypto';
import { decryptStringFromSender, isEncryptedRecipientName } from '@/app/lib/cross-owner-crypto';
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

export { DesktopOfflineError } from '@/app/lib/desktop-cross-device';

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
      const identity = loadIdentity();
      if (!identity?.privateKeyJwk) return LOCKED_NAME;
      return await decryptStringFromSender(identity.privateKeyJwk, owner, value);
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

export async function listFolders(owner: string, parentFolderId: string | null): Promise<CloudFolder[]> {
  const url = parentFolderId
    ? `${BASE}/user-cloud-folder?parent=${encodeURIComponent(parentFolderId)}`
    : `${BASE}/user-cloud-folder`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'listFolders') as { folders?: CloudFolder[] };
  const raw = Array.isArray(data.folders) ? data.folders : [];
  // 366e: Namen entschlüsseln und client-seitig sortieren — die Server-
  // `ORDER BY name`-Sortierung ist auf Ciphertext bedeutungslos geworden.
  const decrypted = await Promise.all(raw.map((f) => decryptCloudFolderName(owner, f)));
  return sortByName(decrypted);
}

export async function listFiles(
  owner: string,
  folderId: string,
  tagFilter?: string,
): Promise<CloudFile[]> {
  const params = new URLSearchParams({ folder_id: folderId });
  const trimmedTag = (tagFilter ?? '').trim();
  if (trimmedTag) params.set('tag', trimmedTag);
  const res = await fetch(`${BASE}/user-cloud-file?${params.toString()}`, {
    headers: { 'x-aregoland-id': owner },
  });
  const data = await jsonOrThrow(res, 'listFiles') as { files?: CloudFile[] };
  const raw = Array.isArray(data.files) ? data.files : [];
  // 366e: Namen entschlüsseln; Server-Sortierung (created_at DESC) bleibt.
  return Promise.all(raw.map((f) => decryptCloudFileName(owner, f)));
}

export async function getFolder(owner: string, folderId: string): Promise<CloudFolder | null> {
  // Kein dedizierter Single-Folder-Endpoint — wir laden über die Eltern-Ebene.
  // Für Breadcrumb-Navigation arbeiten wir mit einer lokalen Path-Liste, deshalb
  // wird das hier kaum gebraucht. Belassen wir auf null, wenn der direkte
  // Treffer fehlt.
  const all = await listFolders(owner, null);
  const top = all.find((f) => f.id === folderId);
  if (top) return top;
  return null;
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
  const timestamp = Date.now();
  const encName = encryptedNameOverride ?? await encryptCloudName(owner, name); // 366e
  const canonical = `cloud-folder-create|${owner}|${encName}|${parentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, name: encName,
      parent_folder_id: parentFolderId ?? undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createFolder') as { folder: CloudFolder };
  return decryptCloudFolderName(owner, data.folder);
}

export async function renameFolder(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  newName: string,
): Promise<CloudFolder> {
  const timestamp = Date.now();
  const encName = await encryptCloudName(owner, newName); // 366e
  const canonical = `cloud-folder-update|${folderId}|${owner}|${encName}||${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, name: encName, signature, timestamp }),
  });
  const data = await jsonOrThrow(res, 'renameFolder') as { folder: CloudFolder };
  return decryptCloudFolderName(owner, data.folder);
}

export async function moveFolder(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  newParentFolderId: string | null,
): Promise<CloudFolder> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-update|${folderId}|${owner}||${newParentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      parent_folder_id: newParentFolderId ?? null,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'moveFolder') as { folder: CloudFolder };
  return data.folder;
}

export async function deleteFolder(signingKey: SigningKey, owner: string, folderId: string): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-delete|${folderId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'deleteFolder');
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

export async function getUploadUrl(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
): Promise<UploadUrlResponse> {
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
  },
): Promise<CloudFile> {
  const timestamp = Date.now();
  const storageProvider = args.storage_provider ?? '';
  const deletableAfter = args.deletable_after ?? '';
  const { encrypted_name_override: _override, ...wireArgs } = args; // 486a: nicht an den Server schicken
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
  return decryptCloudFileName(owner, data.file);
}

// ── 1226b: Lösch-Kennzeichen pro Datei nachträglich setzen ────────────────
export async function setUserFileDeletableAfter(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  deletableAfter: string | null,
): Promise<CloudFile> {
  const timestamp = Date.now();
  const value = deletableAfter ?? '';
  const canonical = `cloud-file-deletable-after|${fileId}|${owner}|${value}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/deletable-after`,
    {
      method: 'PATCH',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, deletable_after: value || null, signature, timestamp }),
    },
  );
  const data = await jsonOrThrow(res, 'setUserFileDeletableAfter') as { file: CloudFile };
  return data.file;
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
  const timestamp = Date.now();
  const canonical = `cloud-file-tag-add|${fileId}|${owner}|${trimmed}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/tag`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, tag: trimmed, signature, timestamp }),
    },
  );
  const data = await jsonOrThrow(res, 'addFileTag') as { tags?: string[] };
  return Array.isArray(data.tags) ? data.tags : [];
}

export async function removeFileTag(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  tag: string,
): Promise<string[]> {
  const trimmed = tag.trim();
  if (!trimmed) throw new Error('removeFileTag: empty tag');
  const timestamp = Date.now();
  const canonical = `cloud-file-tag-remove|${fileId}|${owner}|${trimmed}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/tag/${encodeURIComponent(trimmed)}`,
    {
      method: 'DELETE',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, signature, timestamp }),
    },
  );
  const data = await jsonOrThrow(res, 'removeFileTag') as { tags?: string[] };
  return Array.isArray(data.tags) ? data.tags : [];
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

// ── 1226b: Cross-Owner-Lösch-Anfrage (Patient → Haus) ─────────────────────
export async function requestCrossOwnerDeletion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  reason: string,
): Promise<{ request_id: string }> {
  const timestamp = Date.now();
  const cleanReason = (reason || '').slice(0, 500);
  const canonical = `cloud-file-delete-request|${fileId}|${owner}|${cleanReason}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/delete-request`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({ owner, reason: cleanReason, signature, timestamp }),
    },
  );
  const data = await jsonOrThrow(res, 'requestCrossOwnerDeletion') as { request_id: string };
  return data;
}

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

export async function getFolderProviderChain(
  owner: string,
  folderId: string,
): Promise<FolderProviderChainResponse> {
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}/providers`, {
    headers: { 'x-aregoland-id': owner },
  });
  return await jsonOrThrow(res, 'getFolderProviderChain') as FolderProviderChainResponse;
}

export async function setFolderProviderChain(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  providers: Array<{ provider: string; config?: Record<string, unknown> }>,
): Promise<FolderProviderChainResponse> {
  const timestamp = Date.now();
  const providerCsv = providers.map((p) => p.provider).join(',');
  const canonical = `cloud-folder-providers|${folderId}|${owner}|${providerCsv}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}/providers`, {
    method: 'PUT',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, providers, signature, timestamp }),
  });
  return await jsonOrThrow(res, 'setFolderProviderChain') as FolderProviderChainResponse;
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
  const timestamp = Date.now();
  const canonical = `cloud-test-connection|${owner}|${provider}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-test-connection`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, provider, config, signature, timestamp }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return { ok: false, detail: `HTTP ${res.status}: ${text.slice(0, 200)}` };
  }
  return await res.json() as { ok: boolean; detail?: string };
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

export async function uploadBlobWithChain(
  candidates: UploadCandidate[],
  blob: Blob,
  contentType: string,
  crossDevice?: CrossDeviceBridgeContext,
): Promise<{ provider: string; storage_key: string }> {
  if (!candidates.length) throw new Error('upload chain leer');
  let lastErr: unknown = null;
  for (const candidate of candidates) {
    try {
      // 1227a: Aregoland-Desktop-Adapter — Server liefert `tauri-bridge:<key>`
      // als upload_url. In Tauri-Kontext schreiben wir lokal über die Bridge.
      // 1227c: außerhalb von Tauri + mit `desktop_bridge_token` versuchen wir
      // Cross-Device-Relay zur PC-Wolke des Eigentümers. Ohne Token oder ohne
      // Cross-Device-Kontext überspringen wir den Kandidaten.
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
              // PC-Wolke offline → kein Server-Puffer (373); der Aufrufer zeigt
              // „PC offline" und der Nutzer wiederholt selbst, sobald er online ist.
              lastErr = bridgeErr;
              continue;
            }
            lastErr = bridgeErr;
            console.warn(`[Cloud-1227c] Cross-Device-Upload ${candidate.provider}:`, bridgeErr);
            continue;
          }
        }
        console.warn(`[Cloud-1227a] Provider ${candidate.provider} braucht Aregoland-Desktop — überspringen`);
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
 * 1227a/1227c: Datei-Roundtrip-Helfer. Erkennt `tauri-bridge:<key>`-Marker
 * und liest entweder lokal (Tauri-Webview) oder über das Cross-Device-
 * Relay (`crossDevice`-Kontext, Browser-Fall). HTTP-URLs gehen über fetch.
 *
 * `mimeType` ist nur für die Bridge-Pfade nötig (Antwort hat keinen
 * Content-Type-Header); fetch-Antworten setzen ihn selbst.
 */
export async function fetchCloudBlob(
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
      return await downloadViaDesktopBridge(
        bridgeOptions.desktopBridgeToken,
        mimeType,
        bridgeOptions.crossDevice,
      );
    }
    throw new Error('cloud.desktopRequiresTauri');
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`download_get_${res.status}`);
  }
  return await res.blob();
}

export interface DownloadDescriptor {
  url: string;
  /** 1227c: Bei `tauri-bridge:`-Downloads das Cross-Device-Bridge-Token. */
  desktopBridgeToken?: string;
}

export async function getDownloadDescriptor(owner: string, fileId: string): Promise<DownloadDescriptor> {
  const url = `${BASE}/user-cloud-file/download-url?file_id=${encodeURIComponent(fileId)}`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'getDownloadUrl') as { download_url: string; desktop_bridge_token?: string };
  return { url: data.download_url, desktopBridgeToken: data.desktop_bridge_token };
}

/** Backwards-Compat-Wrapper für Aufrufer, die nur den nackten URL brauchen
 *  (Lesezeichen-Pfad, ältere Tests). Neue Cross-Device-Aufrufer verwenden
 *  `getDownloadDescriptor` und reichen den Bridge-Token weiter. */
export async function getDownloadUrl(owner: string, fileId: string): Promise<string> {
  const descr = await getDownloadDescriptor(owner, fileId);
  return descr.url;
}

export async function deleteFile(signingKey: SigningKey, owner: string, fileId: string): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-file-delete|${fileId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'deleteFile');
}

// ── 1242: Papierkorb (Card 10.16) ──────────────────────────────────────────

export async function listTrashFiles(owner: string): Promise<CloudFile[]> {
  const res = await fetch(`${BASE}/user-cloud-file/trash`, {
    headers: { 'x-aregoland-id': owner },
  });
  const data = await jsonOrThrow(res, 'listTrashFiles') as { files?: CloudFile[] };
  const raw = data.files ?? [];
  return Promise.all(raw.map((f) => decryptCloudFileName(owner, f))); // 366e
}

export async function restoreFile(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-file-restore|${fileId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/restore`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'restoreFile');
}

export async function purgeFile(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-file-purge|${fileId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/purge`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'purgeFile');
}

export async function emptyTrash(
  signingKey: SigningKey,
  owner: string,
): Promise<{ purged: number }> {
  const timestamp = Date.now();
  const canonical = `cloud-file-trash-empty|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/trash/empty`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  const data = await jsonOrThrow(res, 'emptyTrash') as { purged?: number };
  return { purged: Number(data.purged) || 0 };
}

// ── 1224c: Lesezeichen-Modus (Card 10.1 Modell b) ──────────────────────────

export async function setFolderBookmarkMode(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  enabled: boolean,
): Promise<CloudFolder> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-bookmark|${folderId}|${owner}|${enabled ? 1 : 0}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}/bookmark-mode`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, enabled, signature, timestamp }),
  });
  const data = await jsonOrThrow(res, 'setFolderBookmarkMode') as { folder: CloudFolder };
  return data.folder;
}

export async function createFileBookmark(
  signingKey: SigningKey,
  owner: string,
  args: { folder_id: string; name: string; mime_type?: string; external_url: string },
): Promise<CloudFile> {
  const timestamp = Date.now();
  const mimeType = args.mime_type ?? 'application/octet-stream';
  // 366o: Die externe Adresse reist jetzt verschlüsselt (Grundsatz „Server
  // sieht nur Ciphertext"). Damit kann der Server die http/https-Whitelist
  // nicht mehr prüfen — die Prüfung wandert hierher, VOR das Verschlüsseln.
  const externalUrl = args.external_url.trim();
  if (!/^https?:\/\//i.test(externalUrl)) {
    throw new Error('cloud.bookmarkUrlSchemeInvalid');
  }
  const encName = await encryptCloudName(owner, args.name); // 366e
  const encUrl = await encryptCloudUrl(owner, externalUrl); // 366o
  const canonical = `cloud-file-bookmark|${owner}|${args.folder_id}|${encName}|${encUrl}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/bookmark`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      folder_id: args.folder_id,
      name: encName,
      mime_type: mimeType,
      external_url: encUrl,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createFileBookmark') as { file: CloudFile };
  return decryptCloudFileName(owner, data.file);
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
  const url = `${BASE}/user-cloud-file/replicas?file_id=${encodeURIComponent(fileId)}`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'listFileReplicas') as { replicas?: CloudFileReplica[] };
  return Array.isArray(data.replicas) ? data.replicas : [];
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
  const res = await fetch(`${BASE}/user-cloud-file/replica`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, file_id: fileId, status }),
  });
  await jsonOrThrow(res, 'reportFileReplica');
}

// ── 1243: Versionierung (Card 10.17) ────────────────────────────────────────

export async function getCloudSettings(owner: string): Promise<CloudSettings> {
  const res = await fetch(`${BASE}/user-cloud-settings`, {
    headers: { 'x-aregoland-id': owner },
  });
  const data = await jsonOrThrow(res, 'getCloudSettings') as Partial<CloudSettings>;
  return {
    default_retention_mode: (data.default_retention_mode as RetentionMode) || 'all',
    default_retention_value: data.default_retention_value ?? null,
  };
}

/**
 * 489a: Wolke-Statistik des Nutzers — Gesamt-Größe + Datei-Anzahl,
 * aufgeschlüsselt nach Typ (Bilder/Videos/Rest), plus pro Top-Ordner dieselbe
 * Aufschlüsselung. Der Server liefert nur Ordner-IDs (Namen sind verschlüsselt);
 * der Aufrufer reicht die entschlüsselten Namen aus der Ordner-Liste nach.
 */
export async function getCloudStats(owner: string): Promise<CloudStats> {
  const res = await fetch(`${BASE}/user-cloud-file/stats`, {
    headers: { 'x-aregoland-id': owner },
  });
  const data = await jsonOrThrow(res, 'getCloudStats') as Partial<CloudStats>;
  const emptyCats = (): CloudStatsCategories => ({
    image: { files: 0, bytes: 0 },
    video: { files: 0, bytes: 0 },
    other: { files: 0, bytes: 0 },
  });
  const total: CloudStatsBucket = {
    files: data.total?.files ?? 0,
    bytes: data.total?.bytes ?? 0,
    categories: data.total?.categories ?? emptyCats(),
  };
  const folders = Array.isArray(data.folders) ? data.folders : [];
  return { owner, total, folders };
}

export async function setCloudSettings(
  signingKey: SigningKey,
  owner: string,
  mode: RetentionMode,
  value: number | null,
): Promise<CloudSettings> {
  const timestamp = Date.now();
  const canonical = `cloud-settings|${owner}|${mode}|${value ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-settings`, {
    method: 'PUT',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      default_retention_mode: mode,
      default_retention_value: value,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'setCloudSettings') as CloudSettings;
  return {
    default_retention_mode: data.default_retention_mode,
    default_retention_value: data.default_retention_value ?? null,
  };
}

export async function getFileVersions(
  owner: string,
  fileId: string,
): Promise<FileVersionsResponse> {
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/versions`,
    { headers: { 'x-aregoland-id': owner } },
  );
  const data = await jsonOrThrow(res, 'getFileVersions') as FileVersionsResponse;
  // 366e: der `current`-Eintrag trägt den (verschlüsselten) Datei-Namen.
  return { ...data, current: await decryptCloudFileName(owner, data.current) };
}

export async function getFileVersionUploadUrl(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  mimeType: string,
): Promise<VersionUploadUrlResponse> {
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
  const timestamp = Date.now();
  const storageProvider = args.storage_provider ?? '';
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
  return data.file;
}

export async function restoreFileVersion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  versionId: string,
): Promise<CloudFile> {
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
  return data.file;
}

export async function deleteFileVersion(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  versionId: string,
): Promise<void> {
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
}

export async function setFileRetention(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  mode: RetentionMode | null,
  value: number | null,
): Promise<CloudFile> {
  const timestamp = Date.now();
  const canonical = `cloud-file-retention|${owner}|${fileId}|${mode ?? ''}|${value ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/retention`,
    {
      method: 'PUT',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify({
        owner,
        retention_mode: mode,
        retention_value: value,
        signature,
        timestamp,
      }),
    },
  );
  const data = await jsonOrThrow(res, 'setFileRetention') as { file: CloudFile };
  return data.file;
}

// ── 1254a/1254b: Direkt-Download-Share-Tokens (Card 10.x) ─────────────────
// Server-Schicht (1254a) hält `user_cloud_share_tokens`; das Frontend (1254b)
// erzeugt + listet + widerruft pro Datei. Der eigentliche Datei-Stream geht
// nicht über die Server, sondern P2P via WebRTC (siehe `cloud-share-host.ts`).

export interface CloudShareToken {
  token: string;
  file_id: string;
  sender_device_id: string;
  sender_pubkey_fingerprint: string | null;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface CreateShareTokenResult {
  token: CloudShareToken;
  /** Volle URL mit URL-Hash-Schlüssel — wird vom Frontend zusammengesetzt. */
  url: string;
}

export async function createShareToken(
  signingKey: SigningKey,
  owner: string,
  fileId: string,
  ttlMs: number,
  senderPubkeyFingerprint?: string,
): Promise<CloudShareToken> {
  const timestamp = Date.now();
  const canonical = `cloud-share-token-create|${fileId}|${owner}|${ttlMs}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const body: Record<string, unknown> = { owner, ttl_ms: ttlMs, signature, timestamp };
  if (senderPubkeyFingerprint) body.sender_pubkey_fingerprint = senderPubkeyFingerprint;
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/share-token`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
      body: JSON.stringify(body),
    },
  );
  const data = await jsonOrThrow(res, 'createShareToken') as CloudShareToken;
  return data;
}

export async function listShareTokens(owner: string, fileId: string): Promise<CloudShareToken[]> {
  const res = await fetch(
    `${BASE}/user-cloud-file/${encodeURIComponent(fileId)}/share-tokens`,
    { headers: { 'x-aregoland-id': owner } },
  );
  const data = await jsonOrThrow(res, 'listShareTokens') as { tokens?: CloudShareToken[] };
  return Array.isArray(data.tokens) ? data.tokens : [];
}

export interface RevokeShareTokenResult {
  ok: boolean;
  token: string;
  file_id: string;
  revoked_at: string;
}

export async function revokeShareToken(
  signingKey: SigningKey,
  owner: string,
  token: string,
): Promise<RevokeShareTokenResult> {
  const timestamp = Date.now();
  const canonical = `cloud-share-token-revoke|${token}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/share-token/${encodeURIComponent(token)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  const data = await jsonOrThrow(res, 'revokeShareToken') as RevokeShareTokenResult;
  return data;
}
