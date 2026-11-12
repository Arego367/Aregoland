/**
 * Pending-Datei-Store (454by) — IndexedDB statt localStorage für die
 * Sender-seitige Datei-Wiederhol-Queue (454br).
 *
 * 4352b: NO LONGER THE QUEUE. The waiting files are orders of the travelling
 * pot (`delivery-queue.ts`, family `file`; `chats.ts`), so any own device can
 * deliver them. This store is only read once at start to move what still lies
 * here (`migrateLegacyFileQueue`), and the hand-over (`native/handover.ts`)
 * still carries a store that was not moved yet. Nothing else writes it.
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
import { sealText, openText, isSealedBytes, type SealedBytes } from './media-at-rest';

/**
 * At rest (2943 I): the bytes of a waiting file (`fileData`) are sealed with
 * the device's at-rest key (`media-at-rest.ts`) and stored as `fileDataSealed`
 * instead. Everything else of the entry stays as it was. Entries written
 * before 2943 carry plaintext `fileData`; they are read as they are and stored
 * sealed on the next write of their room's queue (every change rewrites the
 * whole list).
 */
type StoredPendingFile = Omit<PendingFile, 'fileData'> & { fileData?: string; fileDataSealed?: SealedBytes };

const aadOf = (roomId: string, msgId: string) => `aregoland-pending-file|${roomId}|${msgId}`;

async function sealEntries(roomId: string, files: PendingFile[]): Promise<StoredPendingFile[]> {
  return Promise.all(files.map(async (f) => {
    if (typeof f.fileData !== 'string' || !f.fileData) return f;
    const { fileData, ...rest } = f;
    return { ...rest, fileDataSealed: await sealText(fileData, aadOf(roomId, f.msgId)) };
  }));
}

async function openEntries(roomId: string, stored: StoredPendingFile[]): Promise<PendingFile[]> {
  const out: PendingFile[] = [];
  for (const f of stored) {
    if (!f.fileDataSealed) { out.push(f as PendingFile); continue; }
    const { fileDataSealed, ...rest } = f;
    try {
      if (!isSealedBytes(fileDataSealed)) throw new Error('not sealed bytes');
      out.push({ ...rest, fileData: await openText(fileDataSealed, aadOf(roomId, f.msgId)) } as PendingFile);
    } catch (err) {
      // Unopenable (at-rest key lost): the bytes are gone either way. Keep the
      // entry WITHOUT bytes — the queue's own handling of an entry that has
      // neither `fileData` nor `mediaId` decides, not a silent drop here.
      console.warn('[pending-file-store] sealed entry could not be opened', f.msgId, err);
      out.push(rest as PendingFile);
    }
  }
  return out;
}

/**
 * N4 (cover 3501, card 0.132): one room's stored queue opened for the
 * handover file — the list of `PendingFile` with `fileData` back in the clear
 * (an entry that does not open stays, without bytes, as above).
 */
export function openPendingFilesForHandover(key: IDBValidKey, stored: unknown): Promise<PendingFile[]> {
  return openEntries(String(key), Array.isArray(stored) ? (stored as StoredPendingFile[]) : []);
}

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

async function rawGet(roomId: string): Promise<PendingFile[]> {
  return openEntries(roomId, await rawGetStored(roomId));
}

function rawGetStored(roomId: string): Promise<StoredPendingFile[]> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        tx.onabort = () => reject(tx.error ?? new Error('transaction aborted')); // 2943: an aborted read never fired req.onerror — the caller hung
        const req = tx.objectStore(STORE).get(roomId);
        req.onsuccess = () => resolve((req.result as StoredPendingFile[] | undefined) ?? []);
        req.onerror = () => reject(req.error);
      }),
  );
}

async function rawPut(roomId: string, files: PendingFile[]): Promise<void> {
  // Sealed BEFORE the transaction: an `await` inside it would let it commit.
  const stored = files.length === 0 ? [] : await sealEntries(roomId, files);
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        if (files.length === 0) store.delete(roomId);
        else store.put(stored, roomId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('transaction aborted')); // 2943 (I MED 5): an abort never fired onerror — the caller (and the per-room file lock) hung
      }),
  );
}

function rawAllKeys(): Promise<string[]> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        tx.onabort = () => reject(tx.error ?? new Error('transaction aborted')); // 2943: as rawGet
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
