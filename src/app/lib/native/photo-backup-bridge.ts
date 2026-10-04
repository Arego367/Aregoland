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

/**
 * Zugriffs-Stufe der Medien-Berechtigung (900, Card 10.15 „Zugriffs-Stufen"):
 *   • `full`    — die ganze Galerie, neue Aufnahmen tauchen von selbst auf
 *   • `partial` — nur die vom Nutzer freigegebenen Elemente („Ausgewählte Fotos
 *                 zulassen", Android 14+); frisch Aufgenommenes sieht die App
 *                 systembedingt NICHT, bis der Nutzer es zusätzlich freigibt
 *   • `none`    — nichts
 */
export type MediaAccessMode = 'full' | 'partial' | 'none';

/** Ergebnis einer Permission-Anfrage. `mode` ist `null`, wenn die Hülle die
 *  Stufe (noch) nicht mitschickt — dann ist nur „ja/nein" bekannt. */
export interface MediaPermissionResult {
  granted: boolean;
  mode: MediaAccessMode | null;
}

/** Rohwert aus dem Event auf die bekannten Stufen einengen. Bewusst als
 *  Vergleichs-Kette statt Tabellen-Zugriff: `TABLE[raw]` liefert bei
 *  „__proto__"/„constructor" ein Objekt bzw. eine Funktion statt `undefined`. */
export function normalizeMediaAccessMode(raw: unknown): MediaAccessMode | null {
  return raw === 'full' || raw === 'partial' || raw === 'none' ? raw : null;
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
 *  'aregolandnative:photo-backup-permission-result'-Event (fire-and-forget).
 *  Anstoß dazu gibt `media-permission.ts` — NUR auf eine Nutzer-Handlung hin
 *  (945a), nie beim App-Start. */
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

/** Ausschnitt je Brücken-Aufruf beim stückweisen Lesen (2916c). */
const MEDIA_RANGE_BYTES = 4 * 1024 * 1024;

/**
 * Eine MediaStore-Aufnahme als Blob — Stück für Stück über die Brücke gelesen
 * (2916c), damit ein großes Video nie als EIN Base64 im Speicher liegt. Der
 * Blob wird aus den Stücken zusammengesetzt; der Browser darf seine Teile
 * auslagern. Kennt die Hülle den Stück-Befehl noch nicht (ältere Fassung),
 * geht es über den alten Ganz-Lese-Weg. `null` bei Fehler — der Aufrufer
 * überspringt das Item und versucht es beim nächsten Observer-Tick wieder.
 */
export async function readMediaItemBlob(uri: string, mime: string): Promise<Blob | null> {
  if (!hasTauriAndroidShell()) return null;
  const parts: Blob[] = [];
  let offset = 0;
  try {
    for (;;) {
      const r = await invokeNativePlugin<{ base64: string; size: number }>(
        'read_media_item_range', { uri, offset, length: MEDIA_RANGE_BYTES },
      );
      if (!r || typeof r.base64 !== 'string' || typeof r.size !== 'number') return null;
      const piece = base64ToBytes(r.base64);
      if (piece.length > 0) parts.push(new Blob([piece as BlobPart]));
      offset += piece.length;
      if (offset >= r.size || piece.length === 0) break;
    }
    return new Blob(parts, { type: mime });
  } catch (err) {
    if (offset === 0 && /not found/i.test(String(err))) {
      const bytes = await readMediaItemBytes(uri);
      return bytes ? new Blob([bytes as BlobPart], { type: mime }) : null;
    }
    console.warn('[photo-backup-bridge] readMediaItemBlob (tauri) failed', err);
    return null;
  }
}

type BatchListener = (batch: PhotoBackupBatch) => void;
type PermissionListener = (result: MediaPermissionResult) => void;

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

/** Auf das Ergebnis einer Permission-Anfrage hören. Der Listener bekommt neben
 *  „ja/nein" die Zugriffs-Stufe (`mode`) — bei `partial` sieht die App nur die
 *  freigegebenen Elemente, das gehört dem Nutzer gesagt (945a). */
export function addPermissionResultListener(listener: PermissionListener): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<{ granted?: boolean; mode?: unknown }>).detail;
    const mode = normalizeMediaAccessMode(detail?.mode);
    // `granted` ist die Wahrheit der Hülle; fehlt es, taugt die Stufe als
    // Ersatz (alles außer „none" heißt: irgendetwas ist lesbar).
    const granted = typeof detail?.granted === 'boolean'
      ? detail.granted
      : mode !== null && mode !== 'none';
    try { listener({ granted, mode }); } catch (err) {
      console.warn('[photo-backup-bridge] permission-listener threw', err);
    }
  };
  window.addEventListener('aregolandnative:photo-backup-permission-result', handler);
  return () => window.removeEventListener('aregolandnative:photo-backup-permission-result', handler);
}
