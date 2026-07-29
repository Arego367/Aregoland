/**
 * Aregoland — Foto-Backup-Bridge (Aufgabe 1228b, Card 10.14; Tauri-Android 497ap).
 *
 * Schmale Brücke zur nativen MediaStore-Observer-Schicht: hängt einen
 * ContentObserver an MediaStore.Images/Video und postet Batches per Event.
 *
 * Zwei Laufzeit-Welten, gleicher Web-Code (wie der Rest der Brücke, bridge.ts):
 *   • Tauri-Android          → Tauri-Plugin (`plugin:aregolandnative|*`, async)
 *   • Browser/PWA + PC-Tauri → kein Effekt (Helfer geben null/false zurück)
 *
 * GOTCHA (497ap): Tauri-IPC ist async. Die Abfragen/Befehle, die das Plugin
 * brauchen, geben darum ein Promise zurück; nur `isPhotoBackupAvailable()` bleibt
 * synchron (für Tauri aus der erkannten Shell ableitbar, kein IPC). Die Batch-/
 * Permission-Events kommen über den Plugin→window-Spiegel (bridge.ts
 * bridgeTauriNativeEvents) auf window-Events an — die Hörer unten ändern sich nicht.
 */

import { hasTauriAndroidShell, invokeNativePlugin } from '@/app/lib/native/bridge';

export interface PhotoBackupItem {
  family: 'image' | 'video';
  mediaId: number;
  uri: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dateAddedSeconds: number;
}

export interface PhotoBackupBatch {
  family: 'image' | 'video';
  items: PhotoBackupItem[];
}

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True genau dann, wenn die Bridge auf diesem Gerät verfügbar ist. Synchron —
 *  für Tauri-Android aus der erkannten Shell abgeleitet (das Plugin kann es immer,
 *  minSdk 24), sonst (Browser/PC-Tauri) nicht verfügbar. */
export function isPhotoBackupAvailable(): boolean {
  return hasTauriAndroidShell();
}

/** True wenn der Observer aktuell läuft (Activity-State). */
export async function isPhotoBackupRunning(): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  try { return await invokeNativePlugin<boolean>('is_photo_backup_running'); }
  catch { return false; }
}

/** True, sobald die Hülle IRGENDEINE Medien-Familie lesen darf (900): voller
 *  Zugriff auf Bilder und/oder Videos (READ_MEDIA_IMAGES/VIDEO ab Android 13,
 *  READ_EXTERNAL_STORAGE darunter) ODER der Teil-Zugriff „Ausgewählte Fotos
 *  zulassen" (READ_MEDIA_VISUAL_USER_SELECTED, ab Android 14). Beim Teil-Zugriff
 *  sieht die App nur die freigegebenen Elemente — neue Aufnahmen erst, wenn der
 *  Nutzer sie zusätzlich freigibt. Welche Stufe es ist, sagt das Feld `mode` im
 *  Permission-Ergebnis-Event. */
export async function hasMediaPermissions(): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  try { return await invokeNativePlugin<boolean>('has_media_permissions'); }
  catch { return false; }
}

/** Startet die Permission-Anfrage. Ergebnis kommt asynchron als
 *  'aregolandnative:photo-backup-permission-result'-Event (fire-and-forget). */
export function requestMediaPermissions(): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('request_media_permissions').catch(() => {});
}

export interface EnableResult {
  ok: boolean;
  error?: string;
}

/** Observer einschalten. `includeExisting=false` ist der Default — nur neu
 *  hinzukommende Aufnahmen werden gesichert (Baseline-Snapshot). */
export async function enablePhotoBackup(includeExisting: boolean = false): Promise<EnableResult> {
  if (!hasTauriAndroidShell()) return { ok: false, error: 'unavailable' };
  try {
    await invokeNativePlugin<void>('enable_photo_backup', { includeExisting });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'enable_failed' };
  }
}

export async function disablePhotoBackup(): Promise<EnableResult> {
  if (!hasTauriAndroidShell()) return { ok: false, error: 'unavailable' };
  try {
    await invokeNativePlugin<void>('disable_photo_backup');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'disable_failed' };
  }
}

/** Bytes eines MediaStore-Items via Bridge nachladen. Liefert `null` bei
 *  Fehler — der Aufrufer überspringt dann das Item und versucht es beim
 *  nächsten Observer-Tick wieder. ASYNC (GOTCHA): die Blobs können mehrere MB
 *  groß sein, Tauri-IPC ist async. */
export async function readMediaItemBytes(uri: string): Promise<Uint8Array | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    const r = await invokeNativePlugin<{ base64: string }>('read_media_item_bytes', { uri });
    if (!r || typeof r.base64 !== 'string') return null;
    return base64ToBytes(r.base64);
  } catch (err) {
    console.warn('[photo-backup-bridge] readMediaItemBytes (tauri) failed', err);
    return null;
  }
}

type BatchListener = (batch: PhotoBackupBatch) => void;
type PermissionListener = (granted: boolean) => void;

/** Auf eingehende Foto-/Video-Batches hören. Der Listener bekommt Items, die
 *  zwischen dem letzten Observer-Tick und jetzt im MediaStore aufgetaucht sind.
 *  Rückgabe ist eine Cleanup-Funktion. */
export function addPhotoBatchListener(listener: BatchListener): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<PhotoBackupBatch>).detail;
    if (!detail || !Array.isArray(detail.items)) return;
    try { listener(detail); } catch (err) {
      console.warn('[photo-backup-bridge] listener threw', err);
    }
  };
  window.addEventListener('aregolandnative:photo-backup-batch', handler);
  return () => window.removeEventListener('aregolandnative:photo-backup-batch', handler);
}

/** Auf das Ergebnis einer Permission-Anfrage hören. */
export function addPermissionResultListener(listener: PermissionListener): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<{ granted?: boolean }>).detail;
    try { listener(!!detail?.granted); } catch (err) {
      console.warn('[photo-backup-bridge] permission-listener threw', err);
    }
  };
  window.addEventListener('aregolandnative:photo-backup-permission-result', handler);
  return () => window.removeEventListener('aregolandnative:photo-backup-permission-result', handler);
}
