/**
 * Aregoland — Cloud-Geräteabgleich: Backup-Bereich pro Konto (Aufgabe 486h)
 *
 * Client-Wrapper um die `/user-cloud-backup/*`-Endpoints. Anders als der normale
 * Wolke-Client (`cloud-api.ts`, Zugriff PRO GERÄT) spricht dieser Client den
 * KONTO-Bereich an: alle nicht-abgetrennten Geräte EINES Menschen teilen ihn,
 * Anker ist die AL-ID. So legt Gerät A den Stand ab und Gerät B holt ihn später,
 * OHNE dass beide gleichzeitig online sind — die Cloud wirkt wie ein immer
 * erreichbares Zusatz-Gerät.
 *
 * EISERNE REGEL: Der Server hält nur den INDEX (verschlüsselte Namen + Storage-
 * Keys + „letzte Änderung"-Zeitstempel). Die Bytes liegen verschlüsselt in der
 * EIGENEN Cloud des Nutzers. Datei-/Ordnernamen werden mit dem geräte-
 * übergreifenden Backup-Schlüssel verschlüsselt (`encryptBackupName`, 486a),
 * sodass jedes eigene Gerät dieselbe sichtbare Struktur liest, der Anbieter und
 * der Server aber nur Ciphertext sehen.
 *
 * Der eigentliche Byte-Transfer (Upload/Download zur eigenen Cloud) und die
 * Verteilung des Anbieter-Zugangs (z.B. Hetzner-Schlüssel) sind ein Folge-
 * Schritt — abhängig von Aras' Souveränitäts-Entscheidung. Dieser Client legt
 * das Fundament: den Konto-Index und seinen inkrementellen Abgleich.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';
import { encryptBackupName } from '@/app/lib/cloud-crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface BackupFolder {
  id: string;
  al_id: string;
  parent_folder_id: string | null;
  /** Verschlüsselter Name (`enc:bk1:`) — mit `decryptCloudName` lesbar. */
  name: string;
  writer_device_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface BackupFile {
  id: string;
  al_id: string;
  folder_id: string;
  /** Verschlüsselter Name (`enc:bk1:`). */
  name: string;
  /** Logischer Inhalts-Typ (profile, contacts, chat-chunk, …) — Klartext, kein Geheimnis. */
  content_type: string;
  size_bytes: number;
  storage_provider: string;
  storage_key: string;
  writer_device_id: string;
  created_at: string;
  /** Client-gelieferte „letzte Änderung" der Inhalts-Quelle (ISO). */
  updated_at: string;
  deleted_at: string | null;
}

async function jsonOrThrow(res: Response, where: string): Promise<unknown> {
  if (!res.ok) {
    let detail = '';
    try { detail = JSON.stringify(await res.json()); } catch { /* ignore */ }
    throw new Error(`${where}: HTTP ${res.status} ${detail}`);
  }
  return res.json();
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${prefix}-${b64}`;
}

export function newBackupFileId(): string {
  return randomId('cbfile');
}

export function newBackupFolderId(): string {
  return randomId('cbf');
}

/** Storage-Key unter dem KONTO-Prefix — alle Geräte schreiben in denselben Bucket. */
export function backupStorageKey(alId: string, fileId: string): string {
  return `user-cloud-backup/${alId}/${fileId}`;
}

// ── Ordner ───────────────────────────────────────────────────────────────────

export async function listBackupFolders(
  deviceId: string,
  parentFolderId: string | null,
): Promise<BackupFolder[]> {
  const q = parentFolderId ? `?parent=${encodeURIComponent(parentFolderId)}` : '';
  const res = await fetch(`${BASE}/user-cloud-backup/folders${q}`, {
    headers: { 'x-aregoland-id': deviceId },
  });
  const data = await jsonOrThrow(res, 'listBackupFolders') as { folders: BackupFolder[] };
  return data.folders ?? [];
}

/**
 * Backup-Ordner anlegen (idempotent über die mitgegebene id). Der Name wird mit
 * dem geräte-übergreifenden Backup-Schlüssel verschlüsselt.
 */
export async function createBackupFolder(
  signingKey: SigningKey,
  deviceId: string,
  name: string,
  parentFolderId: string | null,
  folderId: string = newBackupFolderId(),
): Promise<BackupFolder> {
  const encName = await encryptBackupName(name);
  const timestamp = Date.now();
  const canonical = `cloud-backup-folder-create|${deviceId}|${folderId}|${encName}|${parentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-backup/folders`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': deviceId },
    body: JSON.stringify({
      owner: deviceId, id: folderId, name: encName,
      parent_folder_id: parentFolderId ?? undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createBackupFolder') as { folder: BackupFolder };
  return data.folder;
}

// ── Dateien ──────────────────────────────────────────────────────────────────

export async function listBackupFiles(
  deviceId: string,
  folderId: string,
): Promise<BackupFile[]> {
  const res = await fetch(`${BASE}/user-cloud-backup/files?folder_id=${encodeURIComponent(folderId)}`, {
    headers: { 'x-aregoland-id': deviceId },
  });
  const data = await jsonOrThrow(res, 'listBackupFiles') as { files: BackupFile[] };
  return data.files ?? [];
}

export interface BackupFileCommit {
  fileId: string;
  folderId: string;
  /** Klartext-Name — wird hier verschlüsselt. */
  name: string;
  contentType?: string;
  sizeBytes?: number;
  storageKey: string;
  storageProvider?: string;
  /** „letzte Änderung" der Inhalts-Quelle (ISO) — Grundlage für LWW + inkrementell. */
  changeTs: string;
}

/**
 * Datei-Index-Eintrag registrieren/aktualisieren. Idempotent über `fileId`,
 * LWW über `changeTs` (neueste Änderung gewinnt — der Server verwirft einen
 * älteren Stand und meldet `stale: true`).
 */
export async function commitBackupFile(
  signingKey: SigningKey,
  deviceId: string,
  args: BackupFileCommit,
): Promise<{ file: BackupFile; stale: boolean }> {
  const encName = await encryptBackupName(args.name);
  const timestamp = Date.now();
  const canonical = `cloud-backup-file-commit|${deviceId}|${args.fileId}|${args.folderId}|${args.storageKey}|${args.changeTs}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-backup/files/commit`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': deviceId },
    body: JSON.stringify({
      owner: deviceId,
      file_id: args.fileId,
      folder_id: args.folderId,
      name: encName,
      content_type: args.contentType ?? '',
      size_bytes: args.sizeBytes ?? 0,
      storage_key: args.storageKey,
      storage_provider: args.storageProvider ?? '',
      change_ts: args.changeTs,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'commitBackupFile') as { file: BackupFile; stale?: boolean };
  return { file: data.file, stale: !!data.stale };
}

/** Backup-Datei als gelöscht markieren (Grabstein, LWW über `changeTs`). */
export async function deleteBackupFile(
  signingKey: SigningKey,
  deviceId: string,
  fileId: string,
  changeTs: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-backup-file-delete|${deviceId}|${fileId}|${changeTs}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-backup/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': deviceId },
    body: JSON.stringify({ owner: deviceId, change_ts: changeTs, signature, timestamp }),
  });
  await jsonOrThrow(res, 'deleteBackupFile');
}

// ── Inkrementeller Abgleich ──────────────────────────────────────────────────

export interface BackupIndex {
  folders: BackupFolder[];
  files: BackupFile[];
  /** Server-Zeit dieses Abrufs — als nächstes `since` weiterreichen. */
  server_time: string;
}

/**
 * Flacher Index aller Ordner + Dateien des Kontos mit `updated_at > since`,
 * INKLUSIVE Grabsteinen. Ohne `since` = voller Stand (Erstabgleich auf
 * neuem/leerem Gerät). So holt ein Gerät nur, was seit seinem letzten Stand
 * neu/geändert/gelöscht ist.
 */
export async function fetchBackupIndex(
  deviceId: string,
  since: string | null,
): Promise<BackupIndex> {
  const q = since ? `?since=${encodeURIComponent(since)}` : '';
  const res = await fetch(`${BASE}/user-cloud-backup/index${q}`, {
    headers: { 'x-aregoland-id': deviceId },
  });
  const data = await jsonOrThrow(res, 'fetchBackupIndex') as BackupIndex;
  return { folders: data.folders ?? [], files: data.files ?? [], server_time: data.server_time };
}
