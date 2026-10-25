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
  DesktopCloudOfflineError,
  type CloudFolder,
} from '@/app/lib/cloud-api';
import { uploadPreviewCompanion } from '@/app/lib/cloud-preview';
import { encryptForUpload } from '@/app/lib/cloud-crypto';
import { logDiag } from '@/app/lib/diagnostics';
import { putCachedFile } from '@/app/lib/cloud-file-cache';
import { broadcastCloudFileAdded } from '@/app/lib/cloud-file-sync';
import { saveFolderModeOverride } from '@/app/lib/cloud-folder-mode';
import {
  addPhotoBatchListener,
  hasMediaPermissions,
  isPhotoBackupAvailable,
  readMediaItemBytes,
  type PhotoBackupItem,
} from '@/app/lib/native/photo-backup-bridge';
// 577s: Der MediaStore-Observer wird mit der Nest-Auto-Aufnahme geteilt — darum
// über den Zähl-Koordinator ein-/ausschalten, nicht mehr direkt.
import { acquireMediaObserver, releaseMediaObserver } from '@/app/lib/native/media-observer-coordinator';
// 945a: Ohne Galerie-Berechtigung sichert der Manager nichts. Gefragt wird beim
// Einschalten (unten), nie beim Start.
import { ensureMediaPermission } from '@/app/lib/native/media-permission';
// 939: Das Foto-Backup lädt VON SELBST hoch — es wartet im Mobilfunk aufs WLAN,
// solange „Auch im Mobilfunk hochladen" aus ist.
import { shouldDeferAutoUpload, subscribeAutoUploadPolicy } from '@/app/lib/auto-upload-policy';
import { writeLocal, localKeyFamily } from "@/app/lib/local-store";
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

const PHOTO_BACKUP_OBSERVER_OWNER = 'cloud-backup';

export const AUFNAHMEN_FOLDER_NAME = 'Aufnahmen';

const PREF_KEY_PREFIX = 'aregoland.photoBackup.enabled.v1.';
const enabledPrefKey = localKeyFamily(PREF_KEY_PREFIX, {
  stays: "device",
  why: "Ob DIESES Gerät seine Galerie automatisch sichert; braucht die Berechtigung dieses Geräts.",
});
const FOLDER_ID_KEY_PREFIX = 'aregoland.photoBackup.folderId.v1.';
const folderIdKey = localKeyFamily(FOLDER_ID_KEY_PREFIX, {
  stays: "cache",
  why: "Gemerkte Wolke-Ordner-Kennung für die Aufnahmen dieses Geräts.",
});
const RETRY_QUEUE_KEY_PREFIX = 'aregoland.photoBackup.retryQueue.v1.';
const retryQueueKey = localKeyFamily(RETRY_QUEUE_KEY_PREFIX, {
  stays: "transport",
  why: "Warteschlange fehlgeschlagener Hochladungen dieses Geräts.",
});

let cleanupFn: (() => void) | null = null;
let activeIdentity: UserIdentity | null = null;
let uploading = false;
const queue: PhotoBackupItem[] = [];

// ── Pref-Schicht (pro Aregoland-Identity) ─────────────────────────────────

export function isPhotoBackupEnabledPref(deviceId: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try { return localStorage.getItem(PREF_KEY_PREFIX + deviceId) === '1'; } catch { return false; }
}

export function setPhotoBackupEnabledPref(deviceId: string, enabled: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (enabled) writeLocal(enabledPrefKey(deviceId), '1');
    else localStorage.removeItem(PREF_KEY_PREFIX + deviceId);
  } catch { /* Quota egal — der Toggle-State ist nicht kritisch */ }
}

function getCachedFolderId(deviceId: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try { return localStorage.getItem(FOLDER_ID_KEY_PREFIX + deviceId); } catch { return null; }
}

function setCachedFolderId(deviceId: string, id: string): void {
  if (typeof localStorage === 'undefined') return;
  writeLocal(folderIdKey(deviceId), id);
}

function loadRetryQueue(deviceId: string): PhotoBackupItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RETRY_QUEUE_KEY_PREFIX + deviceId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveRetryQueue(deviceId: string, items: PhotoBackupItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (items.length === 0) localStorage.removeItem(RETRY_QUEUE_KEY_PREFIX + deviceId);
    // Drop am Anfang: bei Überlauf das älteste Item rausschmeißen, die
    // neuesten 500 behalten. Neue Fehlversuche werden ans Ende gepusht
    // (processQueue), darum die letzten 500 statt der ersten.
    else writeLocal(retryQueueKey(deviceId), JSON.stringify(items.slice(-500)));
  } catch { /* Quota-egal */ }
}

// ── Aufnahmen-Ordner sicherstellen ────────────────────────────────────────

async function ensureAufnahmenFolder(identity: UserIdentity): Promise<CloudFolder> {
  const deviceId = identity.deviceId;
  const cached = getCachedFolderId(deviceId);
  // Top-Ebene komplett laden — auch wenn wir einen Cached-Treffer haben, prüfen
  // wir, ob er noch existiert. Der Listen-Call ist billig (Top-Ebene hat wenige
  // Einträge).
  const top = await listFolders(deviceId, null);
  if (cached) {
    const hit = top.find((f) => f.id === cached);
    if (hit) return hit;
  }
  const byName = top.find((f) => f.name === AUFNAHMEN_FOLDER_NAME);
  if (byName) {
    setCachedFolderId(deviceId, byName.id);
    return byName;
  }
  const signing = getSigningKey(identity);
  const created = await createFolder(signing, deviceId, AUFNAHMEN_FOLDER_NAME, null);
  setCachedFolderId(deviceId, created.id);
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
  const deviceId = identity.deviceId;
  const signing = getSigningKey(identity);

  // 1) Bytes via Bridge. ASYNC (497ap): Tauri-IPC liefert die (ggf. mehrere MB
  //    großen) Bytes als Promise — darum await statt des alten synchronen Pfads.
  const bytes = await readMediaItemBytes(item.uri);
  if (!bytes) {
    throw new Error('read_media_failed');
  }

  // 2) Upload-URL + Chain-Kandidaten holen.
  const upload = await getUploadUrl(signing, deviceId, folderId);

  // 571 cloud-Sonde: nur Größe, nie Datei-Name/-Inhalt (Inhaltsfreiheit).
  logDiag("cloud", "backup item start", `bytes=${bytes.length}`);

  // 3) Verschluesseln mit dem Master-Key des Nutzers (WCv1, Card 10 Krypto).
  const encrypted = await encryptForUpload(deviceId, bytes.buffer as ArrayBuffer);
  logDiag("cloud", "encrypted for own cloud (E2E)", `bytes=${encrypted.size}`);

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
    // 524ay: Direkt-Transfer-Kontext (Aufnahmen-Ordner) — Gerät→Speicher direkt.
    { folderId },
  );
  // 571 cloud-Sonde: belegt „Inhalt geht an DEINEN Speicher" (Provider der Kette).
  logDiag("cloud", "uploaded to own cloud", `provider=${result.provider}`);

  const mime = item.mimeType || (item.family === 'video' ? 'video/mp4' : 'image/jpeg');
  // 851 Stufe 2 (Option B): winziges Spiegelbild-Companion mit hochladen.
  const previewCompanion = await uploadPreviewCompanion(
    signing, deviceId, folderId, upload.file_id,
    new Blob([new Uint8Array(bytes)], { type: mime }), mime, bytes.length,
  );

  // 5) Metadaten committen.
  await commitFile(signing, deviceId, {
    file_id: upload.file_id,
    folder_id: folderId,
    name: item.name,
    mime_type: mime,
    size_bytes: encrypted.size,
    storage_key: result.storage_key,
    storage_provider: result.provider,
    preview_storage_key: previewCompanion?.storageKey ?? null,
    preview_provider: previewCompanion?.provider ?? null,
  });
  // 571 cloud-Sonde: der Server bekommt NUR Metadaten (kein Datei-Inhalt).
  logDiag("cloud", "metadata committed (server, no content)");

  // 6) Lokaler Cache (Card 10.12) — eigener Upload landet sofort im
  //    IndexedDB-Cache, so daß die Galerie-Tile beim ersten Öffnen ohne
  //    Cloud-Roundtrip auskommt.
  try {
    await putCachedFile(upload.file_id, encrypted, 'application/octet-stream');
  } catch (err) {
    console.warn('[photo-backup] cache-write failed, melde dropped', err);
    try { await reportFileReplica(deviceId, upload.file_id, 'dropped'); } catch { /* */ }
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

/**
 * 939 — Die noch offenen Aufnahmen aufs WLAN warten lassen: sie wandern in die
 * bestehende Warte-Liste auf der Platte (dieselbe wie bei einem Fehlversuch),
 * damit sie einen App-Neustart überleben. KEIN Fehler, kein Verlust — nur „noch
 * nicht dran". Zurück ins WLAN holt sie {@link drainRetryQueue}.
 */
function parkQueue(deviceId: string): void {
  if (queue.length === 0) return;
  const retries = loadRetryQueue(deviceId);
  for (const it of queue) retries.push(it);
  queue.length = 0;
  saveRetryQueue(deviceId, retries);
}

/**
 * 2949 (J F4): Ausgeschaltet heißt ausgeschaltet — auch für das, was schon
 * wartete. Bis 2949 prüfte nur der Eingang (neue Aufnahmen) die Wahl; die
 * Warte-Liste und die laufende Schlange luden nach dem Ausschalten weiter hoch.
 */
function dropPendingWork(deviceId: string): void {
  queue.length = 0;
  saveRetryQueue(deviceId, []);
}

/** Wartende Aufnahmen zurück in die Arbeits-Schlange (Start, WLAN wieder da). */
function drainRetryQueue(deviceId: string): void {
  if (!isPhotoBackupEnabledPref(deviceId)) { dropPendingWork(deviceId); return; }
  const retries = loadRetryQueue(deviceId);
  if (retries.length === 0) return;
  saveRetryQueue(deviceId, []);
  enqueue(retries);
}

async function processQueue(): Promise<void> {
  if (uploading) return;
  if (!activeIdentity) return;
  const identity = activeIdentity;
  uploading = true;
  try {
    // 3642: the upload writes the cloud index (card 10, the core's cards module);
    // a queue drained at the start waits for the module instead of failing.
    if (!cardsReady()) await whenCards();
    while (queue.length > 0) {
      // Vor JEDER Aufnahme neu gefragt: wer mitten in einem Schwung Fotos das
      // WLAN verlässt, soll den Rest nicht übers Datenvolumen schicken.
      if (shouldDeferAutoUpload()) { parkQueue(identity.deviceId); break; }
      // 2949 (J F4): ebenso vor jeder Aufnahme — ausgeschaltet mitten im Schwung.
      if (!isPhotoBackupEnabledPref(identity.deviceId)) { dropPendingWork(identity.deviceId); break; }
      const item = queue.shift()!;
      try {
        const folder = await ensureAufnahmenFolder(identity);
        await uploadOneItem(item, identity, folder.id);
      } catch (err) {
        // 373: Kein Server-Puffer mehr — auch Desktop-offline landet in der
        // lokalen Retry-Queue, damit die Aufnahme nicht verloren geht und beim
        // nächsten Lauf (PC wieder erreichbar) erneut hochgeladen wird.
        if (err instanceof DesktopCloudOfflineError) {
          console.info('[photo-backup] PC-Wolke offline — Aufnahme in Retry-Queue');
        } else {
          console.warn('[photo-backup] upload failed, retry-queue', err);
        }
        // Inzwischen ausgeschaltet → nicht mehr vormerken.
        if (isPhotoBackupEnabledPref(identity.deviceId)) {
          const retries = loadRetryQueue(identity.deviceId);
          retries.push(item);
          saveRetryQueue(identity.deviceId, retries);
        }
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
  drainRetryQueue(identity.deviceId);

  // 939: Wieder im WLAN (oder „Auch im Mobilfunk hochladen" eingeschaltet) →
  // die wartenden Aufnahmen sofort nachholen, statt bis zum nächsten App-Start
  // liegen zu bleiben.
  const offPolicy = subscribeAutoUploadPolicy(() => {
    if (!shouldDeferAutoUpload()) drainRetryQueue(identity.deviceId);
  });

  // Pref → Observer-State synchronisieren. Wir aktivieren den nativen
  // Observer nur, wenn beide Bedingungen erfüllt sind: Pref on UND
  // Permissions erteilt. hasMediaPermissions/bridgeEnable sind auf Tauri-Android
  // async (497ap) — darum in einer eigenen async-Sequenz, ohne die synchrone
  // Cleanup-Rückgabe von initPhotoBackupManager zu blockieren.
  if (isPhotoBackupEnabledPref(identity.deviceId)) {
    // acquireMediaObserver prüft die Berechtigung selbst und schaltet den
    // (geteilten) Observer nur bei erteilter Berechtigung ein. Hat Pref aber
    // keine Permission: der Settings-Toggle ist sichtbar und erklärt das; beim
    // nächsten Settings-Besuch oder Permission-Result-Event wird erneut versucht.
    void acquireMediaObserver(PHOTO_BACKUP_OBSERVER_OWNER);
  }

  const unlisten = addPhotoBatchListener((batch) => {
    if (!isPhotoBackupEnabledPref(identity.deviceId)) return;
    enqueue(batch.items);
  });

  cleanupFn = () => {
    unlisten();
    offPolicy();
    activeIdentity = null;
  };
  return cleanupFn;
}

/** Pref umschalten + Observer synchronisieren. Das Einschalten ist eine
 *  Nutzer-Handlung — fehlt die Galerie-Berechtigung, wird hier danach gefragt
 *  (945a). Sagt der Nutzer Nein, bleibt die Pref NICHT auf AN stehen. */
export async function setPhotoBackupEnabled(identity: UserIdentity, enabled: boolean): Promise<{ ok: boolean; error?: string }> {
  setPhotoBackupEnabledPref(identity.deviceId, enabled);
  if (!enabled) dropPendingWork(identity.deviceId);
  if (!isPhotoBackupAvailable()) return { ok: true };
  if (!enabled) {
    // Nur freigeben — der Observer läuft weiter, wenn die Nest-Auto-Aufnahme
    // ihn noch belegt (geteilter Observer, 577s).
    return await releaseMediaObserver(PHOTO_BACKUP_OBSERVER_OWNER);
  }
  if (!(await hasMediaPermissions())) {
    // Erst jetzt fragen, nicht beim Start: der Dialog gehört an die Stelle, wo
    // der Nutzer gerade selbst etwas eingeschaltet hat.
    const outcome = await ensureMediaPermission();
    if (!outcome.granted) {
      setPhotoBackupEnabledPref(identity.deviceId, false);
      return { ok: false, error: 'no_media_permission' };
    }
  }
  // Beim Anschalten zugleich den Aufnahmen-Ordner auf dem Server anlegen, damit
  // beim ersten Foto-Event der Upload sofort funktioniert (kein Round-trip-Lag).
  try { await ensureAufnahmenFolder(identity); } catch (err) {
    console.warn('[photo-backup] ensureAufnahmenFolder failed', err);
  }
  return await acquireMediaObserver(PHOTO_BACKUP_OBSERVER_OWNER);
}

