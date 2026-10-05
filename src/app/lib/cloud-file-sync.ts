/**
 * Cloud-File-Sync — Multi-Device-Awareness für Wolke-Dateien (Aufgabe 1226a).
 *
 * Lauscht auf `cloud_file_added` / `cloud_file_removed`-Events vom Device-Sync
 * und dispatcht einen lokalen DOM-Event (`aregoland-cloud-file-added` /
 * `aregoland-cloud-file-removed`), den der CloudScreen für ein Refresh
 * der File-Liste abonniert.
 *
 * Aktiver Cache-Pull beim Empfang ist **nicht** implementiert in Phase 1:
 * der Cloud-Master-Key (für E2E-Decrypt) lebt pro Gerät separat in localStorage
 * (siehe `cloud-crypto.ts` Phase-1-Kommentar), Multi-Device-Master-Key-Sync ist
 * eine separate Folge-Welle. Bis dahin kann Gerät B die Bytes nicht
 * entschlüsseln, also lohnt sich der Auto-Pull nicht — der Klick auf die Datei
 * zieht sie via Standard-Download-Pfad in den Cache, wenn der Master-Key passt.
 *
 * `cloud_file_removed` ist hingegen sofort sinnvoll: andere Geräte räumen
 * den verwaisten Cache-Eintrag mit weg, damit nichts ewig auf der Disk hängt.
 *
 * 2949: `cloud_file_added` also arrives for a NEW VERSION of an existing file
 * (same id, other bytes). The local full blob and mirror image of that id then
 * belong to the old content — drop them, the next open loads the new one. The
 * cache/preview stores additionally compare the content key, which covers a
 * missed event (device offline at the time).
 */
import { getDeviceSync, type DeviceSyncEvent } from './device-sync';
import { dropCachedFile } from './cloud-file-cache';
import { dropPreview } from './cloud-preview-store';

let unsubscribe: (() => void) | null = null;

export const CLOUD_FILE_ADDED_EVENT = 'aregoland-cloud-file-added';
export const CLOUD_FILE_REMOVED_EVENT = 'aregoland-cloud-file-removed';

export interface CloudFileAddedDetail {
  fileId: string;
  folderId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface CloudFileRemovedDetail {
  fileId: string;
}

function dispatchAdded(detail: CloudFileAddedDetail): void {
  window.dispatchEvent(new CustomEvent<CloudFileAddedDetail>(CLOUD_FILE_ADDED_EVENT, { detail }));
}

function dispatchRemoved(detail: CloudFileRemovedDetail): void {
  window.dispatchEvent(new CustomEvent<CloudFileRemovedDetail>(CLOUD_FILE_REMOVED_EVENT, { detail }));
}

function handle(event: DeviceSyncEvent): void {
  if (event.type === 'cloud_file_added') {
    dropCachedFile(event.fileId).catch(() => {});
    dropPreview(event.fileId).catch(() => {});
    dispatchAdded({
      fileId: event.fileId,
      folderId: event.folderId,
      name: event.name,
      mimeType: event.mimeType,
      sizeBytes: event.sizeBytes,
    });
    return;
  }
  if (event.type === 'cloud_file_removed') {
    // Lokalen Cache-Eintrag + Spiegelbild mit weg — die Datei existiert nicht mehr.
    dropCachedFile(event.fileId).catch(() => {});
    dropPreview(event.fileId).catch(() => {});
    dispatchRemoved({ fileId: event.fileId });
    return;
  }
}

/** Wird beim App-Start aufgerufen, sobald Identity + EUDI verfügbar sind. */
export function initCloudFileSync(): void {
  if (unsubscribe) return;
  unsubscribe = getDeviceSync().onEvent(handle);
}

/** Lokaler Broadcast-Helper für Upload/Löschung — wird vom CloudScreen genutzt. */
export function broadcastCloudFileAdded(detail: CloudFileAddedDetail): void {
  const event: DeviceSyncEvent = {
    type: 'cloud_file_added',
    fileId: detail.fileId,
    folderId: detail.folderId,
    name: detail.name,
    mimeType: detail.mimeType,
    sizeBytes: detail.sizeBytes,
    ts: new Date().toISOString(),
  };
  getDeviceSync().broadcast(event).catch(() => {});
}

export function broadcastCloudFileRemoved(fileId: string): void {
  const event: DeviceSyncEvent = {
    type: 'cloud_file_removed',
    fileId,
    ts: new Date().toISOString(),
  };
  getDeviceSync().broadcast(event).catch(() => {});
}
