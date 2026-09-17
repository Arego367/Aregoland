/**
 * Pending-Datei-Store (454by) — IndexedDB statt localStorage für die
 * Sender-seitige Datei-Wiederhol-Queue (454br).
 *
 * Grund (454by-Befund): Eine wartende Datei wird als Base64 abgelegt, was sie um
 * rund ein Drittel aufbläht — 5 MB Datei ergeben ~6,7 MB Text. Das sprengt das
 * localStorage-Kontingent (~5 MB, geteilt mit dem ganzen Verlauf): das Vormerken
 * scheiterte dann still und die Datei ging verloren — gerade unter FSK 18, wo es
 * ohne 'pending'-Anzeige keine Spur gibt. IndexedDB ist für Binär-/MB-Größen
 * gedacht und fasst die Datei mühelos.
 *
 * Eine Obergrenze, an der sich das bemessen ließe, gibt es NICHT (mehr): der
 * ChatScreen nimmt jede Datei an, die der Nutzer aussucht. Was hier ankommt,
 * kann also beliebig groß sein — genau darum liegt die Queue hier und nicht im
 * localStorage.
 *
 * Schema: ein Eintrag pro Room (key = roomId, value = PendingFile[]) — gleiche
 * Semantik wie die alte localStorage-Queue. Leere Arrays werden gelöscht, damit
 * `getAllKeys` nur Rooms mit wirklich wartenden Dateien liefert.
 */

import type { PendingFile } from './chats';

const DB_NAME = 'aregoland-pending-files';
const DB_VERSION = 1;
const STORE = 'files';
/** Alt-Schlüssel der localStorage-Queue (454br) — wird einmalig migriert. */
const LEGACY_PREFIX = 'aregoland_pendfile_';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ── Roh-Zugriffe (ohne Migration — sonst Endlos-Rekursion in der Migration) ──

function rawGet(roomId: string): Promise<PendingFile[]> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(roomId);
        req.onsuccess = () => resolve((req.result as PendingFile[] | undefined) ?? []);
        req.onerror = () => reject(req.error);
      }),
  );
}

function rawPut(roomId: string, files: PendingFile[]): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        if (files.length === 0) store.delete(roomId);
        else store.put(files, roomId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

function rawAllKeys(): Promise<string[]> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).getAllKeys();
        req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
        req.onerror = () => reject(req.error);
      }),
  );
}

// ── Einmalige Migration der Alt-Queue aus localStorage (454by) ───────────────
// Kleine Dateien, die unter 454br noch in localStorage gelandet sind, sonst
// stranden. Best-effort; läuft genau einmal pro Sitzung, bevor der erste
// Lese-/Schreib-Zugriff bedient wird.

let ready: Promise<void> | null = null;

function ensureMigrated(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        // Über `key(i)`, nicht `Object.keys(localStorage)`: das läse die rohen,
        // versiegelten Namen des Geräte-Tresors (0.88) statt der echten.
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k !== null && k.startsWith(LEGACY_PREFIX)) keys.push(k);
        }
        for (const key of keys) {
          const roomId = key.slice(LEGACY_PREFIX.length);
          let legacy: PendingFile[];
          try {
            legacy = JSON.parse(localStorage.getItem(key) ?? '[]');
          } catch {
            legacy = [];
          }
          if (legacy.length > 0) {
            const existing = await rawGet(roomId);
            const seen = new Set(existing.map((f) => f.msgId));
            const merged = [...existing, ...legacy.filter((f) => !seen.has(f.msgId))];
            await rawPut(roomId, merged);
          }
          localStorage.removeItem(key);
        }
      } catch {
        // Migration ist best-effort; bei Fehler bleibt der Alt-Eintrag liegen.
      }
    })();
  }
  return ready;
}

// ── Öffentliche API (nach Migration) ─────────────────────────────────────────

export async function idbGetFiles(roomId: string): Promise<PendingFile[]> {
  await ensureMigrated();
  return rawGet(roomId);
}

/**
 * Fires after every write of the file queue (1834, Card 0.89) — the state of a
 * chat sending reads this queue, and a write here changes it.
 */
export const PENDING_FILES_CHANGED = 'aregoland-pending-files-changed';

export async function idbPutFiles(roomId: string, files: PendingFile[]): Promise<void> {
  await ensureMigrated();
  await rawPut(roomId, files);
  if (typeof window !== 'undefined') {
    try { window.dispatchEvent(new Event(PENDING_FILES_CHANGED)); } catch { /* no window */ }
  }
}

export async function idbAllRoomIdsWithFiles(): Promise<string[]> {
  await ensureMigrated();
  return rawAllKeys();
}
