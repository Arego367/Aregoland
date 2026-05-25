/**
 * Aregoland — Foto-Backup-Manager (Aufgabe 1228b, Card 10.14).
 *
 * Hört auf neue Items vom nativen MediaStore-/PHPhotoLibrary-Observer
 * (`photo-backup-bridge`) und schickt jede neue Aufnahme durch den bestehenden
 * E2E-Upload-Pfad:
 *
 *   1. „Aufnahmen"-Top-Ordner sicherstellen (anlegen wenn fehlend, Galerie-
 *      Modus als Default in localStorage).
 *   2. Bytes via Bridge nachladen.
 *   3. Mit dem Cloud-Master-Key des Nutzers verschlüsseln (`encryptForUpload`).
 *   4. Über die Provider-Kette des Aufnahmen-Ordners hochladen
 *      (`uploadBlobWithChain` — gleiche Pipeline wie der manuelle Upload).
 *   5. Datei-Metadaten committen + lokal in den IndexedDB-Cache schreiben +
 *      Multi-Device-Broadcast.
 *
 * Konkurrenz: maximal eine Datei wird zur Zeit hochgeladen (Serielles Queue —
 * Mobile-Funknetz und Crypto-Roundtrips wollen wir nicht parallel hämmern).
 * Bei Fehler kommt das Item in eine kleine Retry-Liste in localStorage und
 * wird beim nächsten App-Start neu versucht.
 */

import { getSigningKey, type UserIdentity } from '@/app/auth/identity';
import {
  createFolder,
  listFolders,
  getUploadUrl,
  commitFile,
  reportFileReplica,
  uploadBlobWithChain,
  DesktopOfflineQueuedError,
  type CloudFolder,
} from '@/app/lib/cloud-api';
import { encryptForUpload } from '@/app/lib/cloud-crypto';
import { putCachedFile } from '@/app/lib/cloud-file-cache';
import { broadcastCloudFileAdded } from '@/app/lib/cloud-file-sync';
import { saveFolderModeOverride } from '@/app/lib/cloud-folder-mode';
import {
  addPhotoBatchListener,
  enablePhotoBackup as bridgeEnable,
  disablePhotoBackup as bridgeDisable,
  hasMediaPermissions,
  isPhotoBackupAvailable,
  readMediaItemBytes,
  type PhotoBackupItem,
} from '@/app/lib/native/photo-backup-bridge';

export const AUFNAHMEN_FOLDER_NAME = 'Aufnahmen';

const PREF_KEY_PREFIX = 'aregoland.photoBackup.enabled.v1.';
const FOLDER_ID_KEY_PREFIX = 'aregoland.photoBackup.folderId.v1.';
const RETRY_QUEUE_KEY_PREFIX = 'aregoland.photoBackup.retryQueue.v1.';
const PROMPTED_KEY_PREFIX = 'aregoland.photoBackup.prompted.v1.';

let cleanupFn: (() => void) | null = null;
let activeIdentity: UserIdentity | null = null;
let uploading = false;
const queue: PhotoBackupItem[] = [];

// ── Pref-Schicht (pro Aregoland-Identity) ─────────────────────────────────

export function isPhotoBackupEnabledPref(aregolandId: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try { return localStorage.getItem(PREF_KEY_PREFIX + aregolandId) === '1'; } catch { return false; }
}

export function setPhotoBackupEnabledPref(aregolandId: string, enabled: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (enabled) localStorage.setItem(PREF_KEY_PREFIX + aregolandId, '1');
    else localStorage.removeItem(PREF_KEY_PREFIX + aregolandId);
  } catch { /* Quota egal — der Toggle-State ist nicht kritisch */ }
}

export function hasBeenPrompted(aregolandId: string): boolean {
  if (typeof localStorage === 'undefined') return true;
  try { return localStorage.getItem(PROMPTED_KEY_PREFIX + aregolandId) === '1'; } catch { return true; }
}

export function markAsPrompted(aregolandId: string): void {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(PROMPTED_KEY_PREFIX + aregolandId, '1'); } catch { /* */ }
}

function getCachedFolderId(aregolandId: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try { return localStorage.getItem(FOLDER_ID_KEY_PREFIX + aregolandId); } catch { return null; }
}

function setCachedFolderId(aregolandId: string, id: string): void {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(FOLDER_ID_KEY_PREFIX + aregolandId, id); } catch { /* */ }
}

function loadRetryQueue(aregolandId: string): PhotoBackupItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RETRY_QUEUE_KEY_PREFIX + aregolandId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveRetryQueue(aregolandId: string, items: PhotoBackupItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (items.length === 0) localStorage.removeItem(RETRY_QUEUE_KEY_PREFIX + aregolandId);
    else localStorage.setItem(RETRY_QUEUE_KEY_PREFIX + aregolandId, JSON.stringify(items.slice(0, 500)));
  } catch { /* Quota-egal */ }
}

// ── Aufnahmen-Ordner sicherstellen ────────────────────────────────────────

async function ensureAufnahmenFolder(identity: UserIdentity): Promise<CloudFolder> {
  const aregolandId = identity.aregolandId;
  const cached = getCachedFolderId(aregolandId);
  // Top-Ebene komplett laden — auch wenn wir einen Cached-Treffer haben, prüfen
  // wir, ob er noch existiert. Der Listen-Call ist billig (Top-Ebene hat wenige
  // Einträge).
  const top = await listFolders(aregolandId, null);
  if (cached) {
    const hit = top.find((f) => f.id === cached);
    if (hit) return hit;
  }
  const byName = top.find((f) => f.name === AUFNAHMEN_FOLDER_NAME);
  if (byName) {
    setCachedFolderId(aregolandId, byName.id);
    return byName;
  }
  const signing = getSigningKey(identity);
  const created = await createFolder(signing, aregolandId, AUFNAHMEN_FOLDER_NAME, null);
  setCachedFolderId(aregolandId, created.id);
  // Galerie-Modus als Default für den frischen Ordner — der Pro-Ordner-Modus
  // (Card 10.6) liest manuelle Wahl aus localStorage; wir setzen hier
  // einmalig den Wunsch-Default. Auto-Erkennung griffe später ohnehin, weil
  // der Ordner zu 100 % aus Bildern/Videos besteht — der Override stellt
  // sicher, dass die erste Tile-Sicht direkt Galerie ist, auch bevor die
  // Auto-Erkennung Daten hat.
  try { saveFolderModeOverride(created.id, 'gallery'); } catch { /* */ }
  return created;
}

// ── Upload-Pipeline pro Item ──────────────────────────────────────────────

async function uploadOneItem(item: PhotoBackupItem, identity: UserIdentity, folderId: string): Promise<void> {
  const aregolandId = identity.aregolandId;
  const signing = getSigningKey(identity);

  // 1) Bytes via Bridge.
  const bytes = readMediaItemBytes(item.uri);
  if (!bytes) {
    throw new Error('read_media_failed');
  }

  // 2) Upload-URL + Chain-Kandidaten holen.
  const upload = await getUploadUrl(signing, aregolandId, folderId);

  // 3) Verschluesseln mit dem Master-Key des Nutzers (WCv1, Card 10 Krypto).
  const encrypted = await encryptForUpload(aregolandId, bytes.buffer as ArrayBuffer);

  // 4) Über die Provider-Kette hochladen (gleicher Pfad wie der manuelle
  //    Upload im CloudScreen — Aregoland-Desktop / OneDrive / Google Drive /
  //    eigener Server, je nach Konfiguration der Aufnahmen-Ordner-Chain).
  const candidates = upload.candidates && upload.candidates.length
    ? upload.candidates
    : [{
        position: 0,
        provider: upload.storage_provider,
        storage_key: upload.storage_key,
        upload_url: upload.upload_url,
      }];
  const result = await uploadBlobWithChain(
    candidates,
    encrypted,
    'application/octet-stream',
    { signingKey: signing, requester: aregolandId },
  );

  // 5) Metadaten committen.
  await commitFile(signing, aregolandId, {
    file_id: upload.file_id,
    folder_id: folderId,
    name: item.name,
    mime_type: item.mimeType || (item.family === 'video' ? 'video/mp4' : 'image/jpeg'),
    size_bytes: encrypted.size,
    storage_key: result.storage_key,
    storage_provider: result.provider,
  });

  // 6) Lokaler Cache (Card 10.12) — eigener Upload landet sofort im
  //    IndexedDB-Cache, so daß die Galerie-Tile beim ersten Öffnen ohne
  //    Cloud-Roundtrip auskommt.
  try {
    await putCachedFile(upload.file_id, encrypted, 'application/octet-stream');
  } catch (err) {
    console.warn('[photo-backup] cache-write failed, melde dropped', err);
    try { await reportFileReplica(aregolandId, upload.file_id, 'dropped'); } catch { /* */ }
  }

  // 7) Multi-Device-Broadcast.
  broadcastCloudFileAdded({
    fileId: upload.file_id,
    folderId,
    name: item.name,
    mimeType: item.mimeType || (item.family === 'video' ? 'video/mp4' : 'image/jpeg'),
    sizeBytes: encrypted.size,
  });
}

async function processQueue(): Promise<void> {
  if (uploading) return;
  if (!activeIdentity) return;
  const identity = activeIdentity;
  uploading = true;
  try {
    while (queue.length > 0) {
      const item = queue.shift()!;
      try {
        const folder = await ensureAufnahmenFolder(identity);
        await uploadOneItem(item, identity, folder.id);
      } catch (err) {
        // Bei Desktop-offline geben wir dem Provider eine zweite Chance über
        // die Inbox-Pufferung (1227c). Andere Fehler: in die Retry-Queue.
        if (err instanceof DesktopOfflineQueuedError) {
          console.info('[photo-backup] Desktop offline — gepuffert serverseitig');
          continue;
        }
        console.warn('[photo-backup] upload failed, retry-queue', err);
        const retries = loadRetryQueue(identity.aregolandId);
        retries.push(item);
        saveRetryQueue(identity.aregolandId, retries);
      }
    }
  } finally {
    uploading = false;
  }
}

function enqueue(items: PhotoBackupItem[]): void {
  for (const it of items) queue.push(it);
  void processQueue();
}

// ── Public init / teardown ────────────────────────────────────────────────

/**
 * Startet den Manager. No-Op außerhalb einer nativen Hülle. Wenn die Nutzer-
 * Präferenz aus ist oder die Bridge keine Medien-Permissions hat, wird der
 * Observer nicht aktiviert; der Manager wartet auf den nächsten Toggle-Klick.
 */
export function initPhotoBackupManager(identity: UserIdentity): () => void {
  if (cleanupFn) cleanupFn();
  cleanupFn = null;
  activeIdentity = identity;

  if (!isPhotoBackupAvailable()) return () => { activeIdentity = null; };

  // Retry-Queue beim Start mit reinziehen.
  const retries = loadRetryQueue(identity.aregolandId);
  if (retries.length > 0) {
    saveRetryQueue(identity.aregolandId, []);
    enqueue(retries);
  }

  // Pref → Observer-State synchronisieren. Wir aktivieren den nativen
  // Observer nur, wenn beide Bedingungen erfüllt sind: Pref on UND
  // Permissions erteilt.
  if (isPhotoBackupEnabledPref(identity.aregolandId)) {
    if (hasMediaPermissions()) bridgeEnable(false);
    // Hat Pref aber keine Permission: der Settings-Toggle ist sichtbar und
    // erklärt das. Beim nächsten Settings-Besuch oder Permission-Result-Event
    // wird automatisch erneut versucht.
  }

  const unlisten = addPhotoBatchListener((batch) => {
    if (!isPhotoBackupEnabledPref(identity.aregolandId)) return;
    enqueue(batch.items);
  });

  cleanupFn = () => {
    unlisten();
    activeIdentity = null;
  };
  return cleanupFn;
}

/** Pref umschalten + Observer synchronisieren. Wenn Permissions fehlen, gibt
 *  der Aufrufer (Settings-Toggle) sie vorher an — sonst kommt nur die Pref
 *  durch und der Observer bleibt aus. */
export async function setPhotoBackupEnabled(identity: UserIdentity, enabled: boolean): Promise<{ ok: boolean; error?: string }> {
  setPhotoBackupEnabledPref(identity.aregolandId, enabled);
  if (!isPhotoBackupAvailable()) return { ok: true };
  if (!enabled) {
    return bridgeDisable();
  }
  if (!hasMediaPermissions()) {
    return { ok: false, error: 'no_media_permission' };
  }
  // Beim Anschalten zugleich den Aufnahmen-Ordner auf dem Server anlegen, damit
  // beim ersten Foto-Event der Upload sofort funktioniert (kein Round-trip-Lag).
  try { await ensureAufnahmenFolder(identity); } catch (err) {
    console.warn('[photo-backup] ensureAufnahmenFolder failed', err);
  }
  return bridgeEnable(false);
}

/** Für Tests/Diagnose: aktuelle Queue-Länge (in Erinnerung + Retry-Persist). */
export function getPhotoBackupQueueStats(aregolandId: string): { inMemory: number; persistedRetries: number } {
  return { inMemory: queue.length, persistedRetries: loadRetryQueue(aregolandId).length };
}
