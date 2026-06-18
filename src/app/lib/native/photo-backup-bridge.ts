/**
 * Aregoland — Foto-Backup-Bridge (Aufgabe 1228b, Card 10.14; Tauri-Android 497ap).
 *
 * Schmale Brücke zur nativen MediaStore-Observer-Schicht: hängt einen
 * ContentObserver an MediaStore.Images/Video und postet Batches per Event.
 *
 * Drei Laufzeit-Welten, gleicher Web-Code (wie der Rest der Brücke, bridge.ts):
 *   • Tauri-Android  → Tauri-Plugin (`plugin:aregolandnative|*`, async)
 *   • alte Kotlin-APK → window.AregoPhotoBackup (synchrones JS-Interface, Fallback)
 *   • Browser/PWA + PC-Tauri → kein Effekt (Helfer geben null/false zurück)
 *
 * GOTCHA (497ap): Tauri-IPC ist async, die alte window-Brücke war synchron. Die
 * Abfragen/Befehle, die das Plugin brauchen, geben darum ein Promise zurück; nur
 * `isPhotoBackupAvailable()` bleibt synchron (für Tauri aus der erkannten Shell
 * ableitbar, kein IPC). Die Batch-/Permission-Events kommen über den Plugin→window-
 * Spiegel (bridge.ts bridgeTauriNativeEvents) auf denselben window-Events an wie
 * die alte Hülle — die Hörer unten ändern sich nicht.
 */

import { hasTauriAndroidShell, invokeNativePlugin } from '@/app/lib/native/bridge';

interface PhotoBackupNativeApi {
  isPhotoBackupAvailable(): boolean;
  isPhotoBackupEnabled(): boolean;
  hasMediaPermissions(): boolean;
  requestMediaPermissions(): void;
  enablePhotoBackup(includeExisting: boolean): string;
  disablePhotoBackup(): string;
  readMediaItemBytes(uriString: string): string;
}

declare global {
  interface Window {
    AregoPhotoBackup?: PhotoBackupNativeApi;
  }
}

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

function getApi(): PhotoBackupNativeApi | null {
  if (typeof window === 'undefined') return null;
  return window.AregoPhotoBackup ?? null;
}

function safeParse(raw: string): { ok?: boolean; error?: string; [k: string]: unknown } | null {
  try { return JSON.parse(raw) as { ok?: boolean; error?: string }; } catch { return null; }
}

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True genau dann, wenn die Bridge auf diesem Gerät verfügbar ist. Synchron —
 *  für Tauri-Android aus der erkannten Shell abgeleitet (das Plugin kann es immer,
 *  minSdk 24), sonst über die alte window-Brücke. */
export function isPhotoBackupAvailable(): boolean {
  if (hasTauriAndroidShell()) return true;
  const api = getApi();
  if (!api?.isPhotoBackupAvailable) return false;
  try { return !!api.isPhotoBackupAvailable(); } catch { return false; }
}

/** True wenn der Observer aktuell läuft (Activity-State). */
export async function isPhotoBackupRunning(): Promise<boolean> {
  if (hasTauriAndroidShell()) {
    try { return await invokeNativePlugin<boolean>('is_photo_backup_running'); }
    catch { return false; }
  }
  const api = getApi();
  if (!api?.isPhotoBackupEnabled) return false;
  try { return !!api.isPhotoBackupEnabled(); } catch { return false; }
}

/** True wenn READ_MEDIA_IMAGES + READ_MEDIA_VIDEO (Android 13+) bzw.
 *  READ_EXTERNAL_STORAGE (≤ 12) erteilt sind. */
export async function hasMediaPermissions(): Promise<boolean> {
  if (hasTauriAndroidShell()) {
    try { return await invokeNativePlugin<boolean>('has_media_permissions'); }
    catch { return false; }
  }
  const api = getApi();
  if (!api?.hasMediaPermissions) return false;
  try { return !!api.hasMediaPermissions(); } catch { return false; }
}

/** Startet die Permission-Anfrage. Ergebnis kommt asynchron als
 *  'aregolandnative:photo-backup-permission-result'-Event (fire-and-forget). */
export function requestMediaPermissions(): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('request_media_permissions').catch(() => {});
    return;
  }
  const api = getApi();
  if (!api?.requestMediaPermissions) return;
  try { api.requestMediaPermissions(); } catch (err) {
    console.warn('[photo-backup-bridge] requestMediaPermissions failed', err);
  }
}

export interface EnableResult {
  ok: boolean;
  error?: string;
}

/** Observer einschalten. `includeExisting=false` ist der Default — nur neu
 *  hinzukommende Aufnahmen werden gesichert (Baseline-Snapshot). */
export async function enablePhotoBackup(includeExisting: boolean = false): Promise<EnableResult> {
  if (hasTauriAndroidShell()) {
    try {
      await invokeNativePlugin<void>('enable_photo_backup', { includeExisting });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'enable_failed' };
    }
  }
  const api = getApi();
  if (!api?.enablePhotoBackup) return { ok: false, error: 'unavailable' };
  try {
    const parsed = safeParse(api.enablePhotoBackup(includeExisting));
    if (parsed?.ok) return { ok: true };
    return { ok: false, error: parsed?.error || 'enable_failed' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'enable_threw' };
  }
}

export async function disablePhotoBackup(): Promise<EnableResult> {
  if (hasTauriAndroidShell()) {
    try {
      await invokeNativePlugin<void>('disable_photo_backup');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'disable_failed' };
    }
  }
  const api = getApi();
  if (!api?.disablePhotoBackup) return { ok: false, error: 'unavailable' };
  try {
    const parsed = safeParse(api.disablePhotoBackup());
    if (parsed?.ok) return { ok: true };
    return { ok: false, error: parsed?.error || 'disable_failed' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'disable_threw' };
  }
}

/** Bytes eines MediaStore-Items via Bridge nachladen. Liefert `null` bei
 *  Fehler — der Aufrufer überspringt dann das Item und versucht es beim
 *  nächsten Observer-Tick wieder. ASYNC (GOTCHA): die Blobs können mehrere MB
 *  groß sein, Tauri-IPC ist async. */
export async function readMediaItemBytes(uri: string): Promise<Uint8Array | null> {
  if (hasTauriAndroidShell()) {
    try {
      const r = await invokeNativePlugin<{ base64: string }>('read_media_item_bytes', { uri });
      if (!r || typeof r.base64 !== 'string') return null;
      return base64ToBytes(r.base64);
    } catch (err) {
      console.warn('[photo-backup-bridge] readMediaItemBytes (tauri) failed', err);
      return null;
    }
  }
  const api = getApi();
  if (!api?.readMediaItemBytes) return null;
  try {
    const parsed = safeParse(api.readMediaItemBytes(uri));
    if (!parsed?.ok || typeof parsed.base64 !== 'string') return null;
    return base64ToBytes(parsed.base64);
  } catch (err) {
    console.warn('[photo-backup-bridge] readMediaItemBytes failed', err);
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
