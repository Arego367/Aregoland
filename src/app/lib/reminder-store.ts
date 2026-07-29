/**
 * Der Erinnerungs-Plan auf dem Gerät (IndexedDB `aregoland_reminders`).
 *
 * Warum es diese Datei gibt: Den Plan schrieb bisher AUSSCHLIESSLICH der Service
 * Worker (`src/sw.ts`, Nachricht `SCHEDULE_REMINDER`). In unseren eigenen Apps
 * gibt es aber gar keinen Service Worker — die Android-WebView kennt
 * `navigator.serviceWorker` überhaupt nicht, und im eingebetteten Bundle (Tauri,
 * Android wie PC) wird bewusst keiner registriert (`main-app.tsx`). Dort blieb
 * der Plan darum LEER: nichts geplant, nichts in die native Hülle gespiegelt,
 * nichts an den Server gemeldet. Eine Erinnerung feuerte in der App schlicht nie.
 *
 * Also schreibt die App den Plan jetzt selbst — same-origin, ohne Umweg über den
 * Service Worker. Der Browser-Weg bleibt unberührt: der Service Worker liest
 * dieselbe Datenbank und wird zusätzlich benachrichtigt, damit sein Timer weiter
 * stimmt.
 *
 * EISERNE REGEL: Der Plan liegt auf dem Gerät und geht nirgendwo hin. Wer ihn
 * weiterreicht, tut das lokal (native Hülle, siehe `reminder-sync.ts`).
 *
 * Best-effort: Jede Funktion schluckt Fehler. Ein kaputter/gesperrter
 * IndexedDB darf nie den Aufrufer-Pfad (Termin speichern!) reißen.
 */

/** Muss zum Service Worker (`src/sw.ts`) passen — dieselbe Datenbank. */
export const REMINDER_DB_NAME = 'aregoland_reminders';
export const REMINDER_STORE_NAME = 'reminders';

export interface StoredReminder {
  eventId: string;
  title: string;
  body: string;
  fireAt: number;
}

function openDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(REMINDER_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(REMINDER_STORE_NAME)) {
          db.createObjectStore(REMINDER_STORE_NAME, { keyPath: 'eventId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Eine Schreib-Transaktion ausführen; `false`, wenn nichts geschrieben wurde. */
async function write(run: (store: IDBObjectStore) => void): Promise<boolean> {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REMINDER_STORE_NAME, 'readwrite');
      run(tx.objectStore(REMINDER_STORE_NAME));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** Ganzen Plan lesen (unsortiert). Leere Liste bei jedem Fehler. */
export async function readAllReminders(): Promise<StoredReminder[]> {
  const db = await openDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REMINDER_STORE_NAME, 'readonly');
      const req = tx.objectStore(REMINDER_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredReminder[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** Eine Erinnerung eintragen/ersetzen (Schlüssel ist `eventId`, also idempotent). */
export async function putReminder(reminder: StoredReminder): Promise<void> {
  await write((store) => store.put(reminder));
}

/** Eine Erinnerung entfernen. */
export async function removeReminder(eventId: string): Promise<void> {
  await write((store) => store.delete(eventId));
}

/**
 * Alle Erinnerungen entfernen, deren Kennung mit `prefix` beginnt.
 *
 * Deckt die Unter-Kennungen einer Quelle ab (Serien-Vorkommen `:<datum>:r<i>`,
 * Geburtstag über alle Jahre, Zeitblock über alle Tage, Aufgaben-Nudges über
 * alle Tage), ohne dass der Aufrufer wissen muss, wie viele es sind.
 */
export async function removeRemindersByPrefix(prefix: string): Promise<void> {
  const all = await readAllReminders();
  const matching = all.filter((r) => typeof r.eventId === 'string' && r.eventId.startsWith(prefix));
  if (matching.length === 0) return;
  await write((store) => {
    for (const r of matching) store.delete(r.eventId);
  });
}

/**
 * Abgelaufene Einträge wegräumen (alles mit `fireAt` älter als `cutoff`).
 *
 * Im Browser löscht der Service Worker jede Erinnerung beim Feuern. In unseren
 * eigenen Apps feuert die Plattform (Android-Wecker) bzw. der lokale Läufer —
 * ohne dieses Aufräumen wüchse der Plan sonst unbegrenzt weiter.
 */
export async function prunePastReminders(cutoff: number): Promise<void> {
  const all = await readAllReminders();
  const stale = all.filter((r) => typeof r.fireAt !== 'number' || r.fireAt < cutoff);
  if (stale.length === 0) return;
  await write((store) => {
    for (const r of stale) store.delete(r.eventId);
  });
}
