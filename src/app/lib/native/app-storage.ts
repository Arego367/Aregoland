/**
 * Aregoland — app-private Datei-Ablage der nativen Hülle (Speicher-Umbau).
 *
 * Brücke zu den `app_storage_*`-Commands in `desktop/src-tauri/src/lib.rs`:
 * eine Ablage im APP-PRIVATEN Datenordner (Android: getDataDir, Desktop:
 * app_local_data_dir), außerhalb jedes Browser-Kontingents — das System räumt
 * sie nicht, sie verschwindet nur mit der Deinstallation. Sie ist das Fundament
 * für den Spiegel des Browser-Speichers (Identität, localStorage, IndexedDB).
 *
 * Verhalten:
 *   * Nur in der Tauri-Hülle verfügbar ({@link isAppStorageAvailable}); im
 *     reinen Browser/PWA werfen alle Operationen `app_storage_unavailable` —
 *     gleiche Linie wie die Wolke-Bridge (`tauri_only` in tauri-bridge.ts),
 *     damit kein Aufrufer ein Speichern für gelungen hält, das nie passierte.
 *   * `put` schreibt ATOMAR: Stücke (256 KiB, base64 über die IPC-Grenze) nach
 *     `<key>.part`, am Ende ein Rename aufs Ziel. Absturz mittendrin → der
 *     alte Stand bleibt unversehrt, nur eine `.part`-Leiche bleibt liegen
 *     (überschreibt der nächste put; `list` blendet sie aus).
 *   * Schreib-Zugriffe je Schlüssel serialisiert (Promise-Kette) — zwei
 *     gleichzeitige Flushes verschränken ihre Stücke sonst.
 *
 * Schlüssel-Sprache: relative Pfade mit `/` (z.B. `kv/aregoland_identity`),
 * validiert auf beiden Seiten (kein `..`, kein absoluter Pfad — Rust prüft
 * hart, hier nur die billige Vorprüfung für frühe, klare Fehler).
 */

import { isTauri } from '@/app/lib/tauri-bridge';
import { noteStoreCall, storeAreaOf } from './store-call-stats';

/** Stück-Größe über die IPC-Grenze (Roh-Bytes; base64 bläht ~4/3 auf). */
const CHUNK_BYTES = 256 * 1024;

/** Ist die native Ablage da? Aufrufer prüfen das VOR put/get. */
export function isAppStorageAvailable(): boolean {
  return isTauri();
}

function assertAvailable(): void {
  if (!isTauri()) throw new Error('app_storage_unavailable');
}

function assertKey(key: string): void {
  if (!key || key.length > 512 || key.startsWith('/') || key.includes('..') || key.includes('\0')) {
    throw new Error('app_storage_bad_key');
  }
}

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  // Dynamischer Import — Vite legt das Tauri-Core-Modul in einen eigenen Chunk,
  // der im Browser nie geladen wird (isTauri()-Schranke greift vorher).
  const core = await import('@tauri-apps/api/core');
  // 4518: on Android the call holds the page until the shell took it — that
  // part is what the page-load measure names (`store-call-stats.ts`).
  const t0 = performance.now();
  const answer = core.invoke<T>(cmd, args);
  const data = args.dataB64;
  const file = args.storageKey ?? args.fromKey ?? args.prefix;
  noteStoreCall(performance.now() - t0, typeof data === 'string' ? Math.floor((data.length * 3) / 4) : 0, storeAreaOf(String(file ?? '')));
  return answer;
}

// ── Byte ↔ Base64 (über die JS↔Native-Grenze; Muster native/http.ts) ─────────

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// ── Serialisierung je Schlüssel ───────────────────────────────────────────────

const keyChains = new Map<string, Promise<unknown>>();

function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = keyChains.get(key) ?? Promise.resolve();
  // Auch nach einem Fehler des Vorgängers weiterlaufen — die Kette serialisiert
  // nur, sie vererbt keine Fehler.
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  keyChains.set(key, tail);
  void tail.then(() => {
    if (keyChains.get(key) === tail) keyChains.delete(key);
  });
  return next;
}

// ── Öffentliche API ───────────────────────────────────────────────────────────

/** Wert atomar ablegen (Stücke nach `<key>.part`, dann Rename aufs Ziel). */
export function appStoragePut(key: string, bytes: Uint8Array): Promise<void> {
  assertAvailable();
  assertKey(key);
  return withKeyLock(key, async () => {
    const part = `${key}.part`;
    if (bytes.length === 0) {
      await invoke<void>('app_storage_write', { storageKey: part, dataB64: '', append: false });
    }
    for (let off = 0; off < bytes.length; off += CHUNK_BYTES) {
      const slice = bytes.subarray(off, off + CHUNK_BYTES);
      await invoke<void>('app_storage_write', {
        storageKey: part,
        dataB64: bytesToBase64(slice),
        append: off > 0,
      });
    }
    await invoke<void>('app_storage_rename', { fromKey: part, toKey: key });
  });
}

/** Wert lesen; `null` wenn es den Schlüssel nicht gibt. */
export function appStorageGet(key: string): Promise<Uint8Array | null> {
  assertAvailable();
  assertKey(key);
  return withKeyLock(key, async () => {
    const size = await invoke<number | null>('app_storage_stat', { storageKey: key });
    if (size === null || size === undefined) return null;
    const out = new Uint8Array(size);
    let off = 0;
    while (off < size) {
      const b64 = await invoke<string | null>('app_storage_read', {
        storageKey: key,
        offset: off,
        maxLen: Math.min(CHUNK_BYTES, size - off),
      });
      if (b64 === null || b64 === undefined) return null; // zwischendurch gelöscht
      const chunk = base64ToBytes(b64);
      if (chunk.length === 0) break; // Datei schrumpfte unter `size` — nimm was da ist
      out.set(chunk, off);
      off += chunk.length;
    }
    return off === size ? out : out.slice(0, off);
  });
}

/**
 * 6781: up to `maxLen` bytes from `offset` on; `null` when the key is missing,
 * empty at or past the end. For a look at a file without reading it whole.
 */
export function appStorageReadAt(key: string, offset: number, maxLen: number): Promise<Uint8Array | null> {
  assertAvailable();
  assertKey(key);
  return withKeyLock(key, async () => {
    const b64 = await invoke<string | null>('app_storage_read', { storageKey: key, offset, maxLen });
    return b64 === null || b64 === undefined ? null : base64ToBytes(b64);
  });
}

/** Schlüssel löschen (idempotent) — räumt auch eine `.part`-Leiche mit weg. */
export function appStorageDelete(key: string): Promise<void> {
  assertAvailable();
  assertKey(key);
  return withKeyLock(key, async () => {
    await invoke<void>('app_storage_delete', { storageKey: key });
    await invoke<void>('app_storage_delete', { storageKey: `${key}.part` });
  });
}

/** Alle Schlüssel unter einem Ordner-Präfix (leer = ganze Ablage), sortiert. */
export async function appStorageList(prefix = ''): Promise<string[]> {
  assertAvailable();
  if (prefix) assertKey(prefix);
  const keys = await invoke<string[]>('app_storage_list', { prefix });
  // `.part`-Leichen (abgebrochene Schreibvorgänge) sind kein Bestand.
  return keys.filter((k) => !k.endsWith('.part'));
}
