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
 */
import { getDeviceSync, type DeviceSyncEvent } from './device-sync';
import { dropCachedFile } from './cloud-file-cache';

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
    // Lokalen Cache-Eintrag mit weg — die Datei existiert nicht mehr.
    dropCachedFile(event.fileId).catch(() => {});
    dispatchRemoved({ fileId: event.fileId });
    return;
  }
}

/** Wird beim App-Start aufgerufen, sobald Identity + EUDI verfügbar sind. */
export function initCloudFileSync(): void {
  if (unsubscribe) return;
  unsubscribe = getDeviceSync().onEvent(handle);
}

export function stopCloudFileSync(): void {
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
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
