/**
 * Aregoland — Foto-Backup-Bridge (Aufgabe 1228b, Card 10.14).
 *
 * Schmale Brücke zur nativen MediaStore-/PHPhotoLibrary-Observer-Schicht.
 * Stand Mai 2026:
 *  - Android-Hülle (`AregoPhotoBackup`) ist live, hängt einen ContentObserver
 *    an MediaStore.Images/Video und postet Batches per CustomEvent.
 *  - iOS-Hülle: Stub. Die iOS-Hülle selbst existiert noch nicht — sobald sie
 *    kommt, wird sie ein WKScriptMessageHandler unter dem gleichen Namen
 *    bereitstellen. Bis dahin liefert `isAvailable()` auf iOS `false`, und der
 *    Settings-Toggle erklärt das mit „kommt mit der iOS-Hülle".
 *
 * Im Browser: kein Effekt — alle Helfer geben `null`/`false` zurück.
 */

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

/** True genau dann, wenn die Bridge auf diesem Gerät verfügbar ist. */
export function isPhotoBackupAvailable(): boolean {
  const api = getApi();
  if (!api?.isPhotoBackupAvailable) return false;
  try { return !!api.isPhotoBackupAvailable(); } catch { return false; }
}

/** True wenn der Observer aktuell läuft (Activity-State). */
export function isPhotoBackupRunning(): boolean {
  const api = getApi();
  if (!api?.isPhotoBackupEnabled) return false;
  try { return !!api.isPhotoBackupEnabled(); } catch { return false; }
}

/** True wenn READ_MEDIA_IMAGES + READ_MEDIA_VIDEO (Android 13+) bzw.
 *  READ_EXTERNAL_STORAGE (≤ 12) erteilt sind. */
export function hasMediaPermissions(): boolean {
  const api = getApi();
  if (!api?.hasMediaPermissions) return false;
  try { return !!api.hasMediaPermissions(); } catch { return false; }
}

/** Startet die Permission-Anfrage. Ergebnis kommt asynchron als
 *  'aregolandnative:photo-backup-permission-result'-Event. */
export function requestMediaPermissions(): void {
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
export function enablePhotoBackup(includeExisting: boolean = false): EnableResult {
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

export function disablePhotoBackup(): EnableResult {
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
 *  nächsten Observer-Tick wieder. */
export function readMediaItemBytes(uri: string): Uint8Array | null {
  const api = getApi();
  if (!api?.readMediaItemBytes) return null;
  try {
    const parsed = safeParse(api.readMediaItemBytes(uri));
    if (!parsed?.ok || typeof parsed.base64 !== 'string') return null;
    const bin = atob(parsed.base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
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
