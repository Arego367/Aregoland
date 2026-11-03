/**
 * Aregoland — the phone gallery and the share inbox (cover sheet 4317, card 10).
 *
 * On a child phone under Google Family Link every foreign picker can fall under
 * an expired screen-time limit; the hidden app „Dateien" (DocumentsUI) does for
 * sure. Two ways around it, both read by the app itself:
 *   • the phone gallery — the phone's photos and videos straight from the
 *     MediaStore, with the media permission the photo backup asks for (partial
 *     access on Android 14+ shows only the released items);
 *   • the share inbox — what another app shared with „Aregoland" (Teilen),
 *     copied at once into the app's private storage, waiting until the page
 *     lays it into the Wolke.
 *
 * Android app only. Elsewhere every helper answers „nothing here".
 */

import { hasTauriAndroidShell, invokeNativePlugin } from '@/app/lib/native/bridge';
import { normalizeMediaAccessMode, readMediaItemBlob, type MediaAccessMode } from '@/app/lib/native/photo-backup-bridge';

export interface DeviceMediaItem {
  /** Stable per item: `i<id>` for a picture, `v<id>` for a video. */
  id: string;
  /** `content://media/...` — what the byte and preview reads take. */
  uri: string;
  kind: 'image' | 'video';
  name: string;
  mime: string;
  sizeBytes: number;
  /** When it came onto the phone (ms) — the gallery's order. */
  addedAt: number;
  /** When it was taken (ms); the added time when the phone does not know. */
  takenAt: number;
  width: number;
  height: number;
  /** Videos only; 0 when unknown. */
  durationMs: number;
}

export interface DeviceMediaPage {
  items: DeviceMediaItem[];
  /** Hand to the next call's `before`; `''` when nothing follows. */
  next: string;
  mode: MediaAccessMode;
}

export type SharedFileState = 'copying' | 'ready' | 'failed';
export type SharedFileError = 'no_space' | 'unreadable' | 'too_many';

export interface SharedFile {
  id: string;
  /** As the source app named it; `''` when it gave none (the page names it then). */
  name: string;
  mime: string;
  /** -1 while unknown. */
  sizeBytes: number;
  /** Bytes copied in so far (the bar while `copying`). */
  copiedBytes: number;
  receivedAt: number;
  state: SharedFileState;
  error: SharedFileError | null;
  /** Shared text (a link, a note) rather than a file — stored as UTF-8. */
  text: boolean;
}

const EMPTY_PAGE: DeviceMediaPage = { items: [], next: '', mode: 'none' };

/** Is there a phone gallery and a share inbox here? Synchronous: the Android app only. */
export function isDeviceGalleryAvailable(): boolean {
  return hasTauriAndroidShell();
}

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** One raw gallery row → a typed item, or null when it is not one. */
export function toDeviceMediaItem(raw: unknown): DeviceMediaItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind === 'video' ? 'video' : r.kind === 'image' ? 'image' : null;
  const id = str(r.id);
  const uri = str(r.uri);
  if (!kind || !id || !uri.startsWith('content://media/')) return null;
  const addedAt = num(r.addedAt);
  return {
    id, uri, kind,
    name: str(r.name),
    mime: str(r.mime) || (kind === 'video' ? 'video/*' : 'image/*'),
    sizeBytes: num(r.size),
    addedAt,
    takenAt: num(r.takenAt, addedAt) || addedAt,
    width: num(r.width),
    height: num(r.height),
    durationMs: kind === 'video' ? num(r.durationMs) : 0,
  };
}

/**
 * A page of the phone's photos and videos, newest first. `before` = the
 * previous page's `next` (empty for the top). Without access the page is
 * empty and `mode` says `none`.
 */
export async function listDeviceMedia(before = '', limit = 60): Promise<DeviceMediaPage> {
  if (!hasTauriAndroidShell()) return EMPTY_PAGE;
  const raw = await invokeNativePlugin<{ items?: unknown[]; next?: unknown; mode?: unknown }>(
    'list_device_media', { before: before || null, limit },
  );
  const items = (Array.isArray(raw?.items) ? raw.items : []).map(toDeviceMediaItem).filter((x): x is DeviceMediaItem => x !== null);
  return { items, next: str(raw?.next), mode: normalizeMediaAccessMode(raw?.mode) ?? 'none' };
}

/** A small JPEG preview as a data URL; null when the phone has none or it failed. */
export async function deviceMediaThumbnail(uri: string, size = 256): Promise<string | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    const r = await invokeNativePlugin<{ base64?: string }>('device_media_thumbnail', { uri, size });
    return r?.base64 ? `data:image/jpeg;base64,${r.base64}` : null;
  } catch {
    return null;
  }
}

/** How much of the gallery the app may read now. */
export async function mediaAccessMode(): Promise<MediaAccessMode> {
  if (!hasTauriAndroidShell()) return 'none';
  try { return normalizeMediaAccessMode(await invokeNativePlugin<string>('media_access_mode')) ?? 'none'; }
  catch { return 'none'; }
}

/** Android's page of this app — where a refused permission is given again. */
export async function openAppSettings(): Promise<void> {
  if (!hasTauriAndroidShell()) return;
  try { await invokeNativePlugin('open_app_settings'); } catch { /* nothing to open */ }
}

/**
 * A gallery item as a File, ready for the chat's send path (`handleFileSelect`
 * takes Files). Read in pieces, as the photo backup does. null when it cannot
 * be read (deleted meanwhile, access withdrawn).
 */
export async function deviceMediaFile(item: DeviceMediaItem): Promise<File | null> {
  const blob = await readMediaItemBlob(item.uri, item.mime);
  if (!blob) return null;
  const name = item.name || `${item.kind === 'video' ? 'video' : 'foto'}-${item.id}`;
  return new File([blob], name, { type: item.mime, lastModified: item.takenAt || Date.now() });
}

// ── Share inbox ──────────────────────────────────────────────────────────────

/** One raw inbox entry → a typed entry, or null. */
export function toSharedFile(raw: unknown): SharedFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id) return null;
  const state: SharedFileState = r.state === 'ready' || r.state === 'failed' ? r.state : 'copying';
  const error: SharedFileError | null = r.error === 'no_space' || r.error === 'unreadable' || r.error === 'too_many' ? r.error : null;
  return {
    id,
    name: str(r.name),
    mime: str(r.mime) || 'application/octet-stream',
    sizeBytes: num(r.size, -1),
    copiedBytes: num(r.copied),
    receivedAt: num(r.receivedAt),
    state,
    error: state === 'failed' ? (error ?? 'unreadable') : null,
    text: r.text === true,
  };
}

/** What waits in the share inbox, oldest first. */
export async function listSharedFiles(): Promise<SharedFile[]> {
  if (!hasTauriAndroidShell()) return [];
  try {
    const raw = await invokeNativePlugin<{ items?: unknown[] }>('list_shared_files');
    return (Array.isArray(raw?.items) ? raw.items : []).map(toSharedFile).filter((x): x is SharedFile => x !== null);
  } catch {
    return [];
  }
}

const SHARED_RANGE_BYTES = 4 * 1024 * 1024;

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A ready inbox entry as a File (read in pieces). null when it is not ready or cannot be read. */
export async function sharedFileAsFile(entry: SharedFile, fallbackName: string): Promise<File | null> {
  if (!hasTauriAndroidShell() || entry.state !== 'ready') return null;
  const parts: Blob[] = [];
  let offset = 0;
  try {
    for (;;) {
      const r = await invokeNativePlugin<{ base64: string; size: number }>(
        'read_shared_file_range', { id: entry.id, offset, length: SHARED_RANGE_BYTES },
      );
      if (!r || typeof r.base64 !== 'string' || typeof r.size !== 'number') return null;
      const piece = base64ToBytes(r.base64);
      if (piece.length > 0) parts.push(new Blob([piece as BlobPart]));
      offset += piece.length;
      if (offset >= r.size || piece.length === 0) break;
    }
  } catch (err) {
    console.warn('[device-gallery-bridge] shared file read failed', err);
    return null;
  }
  return new File(parts, entry.name || fallbackName, { type: entry.mime, lastModified: entry.receivedAt || Date.now() });
}

/** Remove an entry from the inbox (it landed in the Wolke, or was thrown away). */
export async function removeSharedFile(id: string): Promise<void> {
  if (!hasTauriAndroidShell()) return;
  await invokeNativePlugin('remove_shared_file', { id });
}

/** Listen for inbox changes (a share arrived, a copy finished). Returns the cleanup. */
export function addSharedFilesListener(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => { try { listener(); } catch (err) { console.warn('[device-gallery-bridge] listener threw', err); } };
  window.addEventListener('aregolandnative:shared-files-changed', handler);
  return () => window.removeEventListener('aregolandnative:shared-files-changed', handler);
}
