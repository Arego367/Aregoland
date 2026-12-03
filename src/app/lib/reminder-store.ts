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

import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { askDay } from '@/app/lib/day-core';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

// The plan's rules — which entries a change removes, a deferral, what is
// pruned, whose plan it is — are card 5's core (`core/src/cards/day/
// reminders.rs`, cover 4021). The database and its transactions stay here:
// the service worker reads the same one.

async function cardsFirst(): Promise<void> {
  if (!cardsReady()) await whenCards();
}

/** Muss zum Service Worker (`src/sw.ts`) passen — dieselbe Datenbank. */
export const REMINDER_DB_NAME = 'aregoland_reminders';
export const REMINDER_STORE_NAME = 'reminders';

/**
 * Der Text einer Erinnerung als STRUKTUR statt als fertiger Satz (2944d #17).
 *
 * Der fertige `title`/`body` daneben ist in der Sprache geschrieben, die beim
 * Planen galt — für die Abnehmer ohne Wortschatz (Service Worker, Android-
 * Wecker). Wer zur Feuer-Zeit einen Wortschatz hat (der lokale Läufer), rendert
 * aus `msg` neu; bei einem Sprachwechsel schreibt der Planer jeden Eintrag mit
 * `msg` in der neuen Sprache um (`rerenderStoredReminders`).
 */
export type ReminderText =
  | { k: 'event'; title: string; allday: boolean; time?: string }
  | { k: 'slot'; title: string; start: string }
  | { k: 'cancel'; subject: string; time: string; status: 'cancelled' | 'substitution'; teacher?: string }
  | { k: 'birthday'; name: string; date: string; age?: number }
  | { k: 'block'; name: string; time: string }
  | { k: 'nudge'; taskId: string; title: string; createdAt: string; day: string }
  | { k: 'task'; title: string; description?: string; date: string }
  /** 5267w: the creator's notice when „Muss bis …" passed undone. */
  | { k: 'taskDue'; title: string; time: string; date: string };

export interface StoredReminder {
  eventId: string;
  title: string;
  body: string;
  fireAt: number;
  /** Struktur des Textes (fehlt bei Einträgen aus älteren Ständen). */
  msg?: ReminderText;
  /**
   * Ursprünglicher Zeitpunkt, wenn die Erinnerung in eine Ruhezeit fiel und
   * an deren Ende verschoben wurde (2944d #10). `fireAt` ist dann das Ende.
   */
  deferredFrom?: number;
}

// ── Eine Verbindung statt einer je Zugriff (2944d #16) ──────────────────────
//
// Vorher öffnete jeder put/delete/read eine eigene Verbindung und schloss sie
// nie: eine 60-Tage-Serie hinterließ so über hundert offene Verbindungen, und
// `deleteDatabase` beim Konto-Löschen blieb an ihnen hängen. Jetzt gibt es eine,
// die bei `versionchange` (jemand will löschen/aufrüsten) sofort zugeht.

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  const p = new Promise<IDBDatabase | null>((resolve) => {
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
      req.onsuccess = () => {
        const db = req.result;
        // Jemand will die Datenbank löschen oder aufrüsten — nicht im Weg stehen.
        db.onversionchange = () => {
          try { db.close(); } catch { /* schon zu */ }
          if (dbPromise === p) dbPromise = null;
        };
        db.onclose = () => { if (dbPromise === p) dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  dbPromise = p;
  // Kein Erfolg → beim nächsten Zugriff neu versuchen statt das `null` zu behalten.
  void p.then((db) => { if (!db && dbPromise === p) dbPromise = null; });
  return p;
}

/** Die gemerkte Verbindung schließen (vor dem Löschen der Datenbank). */
export async function closeReminderDb(): Promise<void> {
  const p = dbPromise;
  dbPromise = null;
  const db = p ? await p : null;
  try { db?.close(); } catch { /* schon zu */ }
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
      // Verbindung inzwischen zu (InvalidStateError) — beim nächsten Mal neu.
      dbPromise = null;
      resolve(false);
    }
  });
}

/** Ganzen Plan lesen (unsortiert). Leere Liste bei jedem Fehler. */
export async function readAllReminders(): Promise<StoredReminder[]> {
  await awaitPlanClaim();
  const db = await openDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REMINDER_STORE_NAME, 'readonly');
      const req = tx.objectStore(REMINDER_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredReminder[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      dbPromise = null;
      resolve([]);
    }
  });
}

/**
 * Plan-Änderung in EINER Transaktion: erst räumen (Kennungen + Vorsilben), dann
 * eintragen. Ein Neu-Planen ist damit atomar — es gibt keinen Moment, in dem
 * der alte Satz weg und der neue noch nicht da ist, und eine Serie kostet eine
 * Transaktion statt einer je Vorkommen.
 *
 * `keepDueAt`: beim NEU-Planen bleibt, was zu diesem Zeitpunkt schon fällig ist,
 * liegen. Der Planer trägt nur Künftiges ein; ohne diese Ausnahme räumte ein
 * Neu-Planen eine gerade fällige, vom Läufer (30-s-Takt) oder Service Worker
 * noch nicht gezeigte Erinnerung weg — sie käme nie. Beim ABSAGEN (Termin weg)
 * fehlt der Wert: dann geht auch das Fällige.
 */
export async function applyReminderChanges(change: {
  removeIds?: readonly string[];
  removePrefixes?: readonly string[];
  put?: readonly StoredReminder[];
  keepDueAt?: number;
}): Promise<boolean> {
  const removeIds = change.removeIds ?? [];
  const prefixes = change.removePrefixes ?? [];
  const puts = change.put ?? [];
  const keepDueAt = change.keepDueAt;
  if (removeIds.length === 0 && prefixes.length === 0 && puts.length === 0) return true;
  await awaitPlanClaim();
  // Without prefixes and `keepDueAt` the core's choice (`change`) is the ids
  // themselves — deleting them unread spares reading the plan and works before
  // the cards module stands (platform glue; held by `day-reminders.json`).
  const choose = prefixes.length > 0 || keepDueAt !== undefined;
  if (choose) await cardsFirst();
  return write((store) => {
    const putAll = () => { for (const r of puts) store.put(r); };
    if (!choose) {
      for (const id of removeIds) store.delete(id);
      putAll();
      return;
    }
    const req = store.getAll();
    req.onsuccess = () => {
      // Under an id or a prefix, unless due by `keepDueAt` — a deferred entry
      // by its ORIGINAL time (it was due already; a replan would clear it and
      // the planner only puts what lies ahead).
      const all = (req.result as StoredReminder[]) ?? [];
      const gone = askDay<string[]>('reminders', 'change', {
        all, removeIds, removePrefixes: prefixes, ...(keepDueAt !== undefined ? { keepDueAt } : {}),
      });
      for (const key of gone) store.delete(key);
      putAll();
    };
  });
}

/** Eine Erinnerung eintragen/ersetzen (Schlüssel ist `eventId`, also idempotent). */
export async function putReminder(reminder: StoredReminder): Promise<void> {
  await applyReminderChanges({ put: [reminder] });
}

/** Mehrere Erinnerungen in einer Transaktion eintragen/ersetzen. */
export async function putReminders(reminders: readonly StoredReminder[]): Promise<void> {
  await applyReminderChanges({ put: reminders });
}

/** Eine Erinnerung entfernen. */
export async function removeReminder(eventId: string): Promise<void> {
  await applyReminderChanges({ removeIds: [eventId] });
}

/** Mehrere Erinnerungen in einer Transaktion entfernen. */
export async function removeReminders(eventIds: readonly string[]): Promise<void> {
  await applyReminderChanges({ removeIds: eventIds });
}

/**
 * Alle Erinnerungen entfernen, deren Kennung mit `prefix` beginnt.
 *
 * Deckt die Unter-Kennungen einer Quelle ab (Serien-Vorkommen `:<datum>:r<i>`,
 * Geburtstag über alle Jahre, Zeitblock über alle Tage, Aufgaben-Nudges über
 * alle Tage), ohne dass der Aufrufer wissen muss, wie viele es sind.
 */
export async function removeRemindersByPrefix(prefix: string): Promise<void> {
  await applyReminderChanges({ removePrefixes: [prefix] });
}

/**
 * Erinnerungen ans Ende einer Ruhezeit verschieben (2944d #10): derselbe
 * Eintrag, neuer Zeitpunkt, der ursprüngliche bleibt in `deferredFrom`. Der
 * Abgleich meldet dem Server danach den neuen Zeitpunkt, die Hülle stellt ihren
 * Wecker darauf.
 */
export async function deferReminders(entries: readonly StoredReminder[], until: number): Promise<void> {
  if (entries.length === 0) return;
  await cardsFirst();
  await applyReminderChanges({ put: askDay<StoredReminder[]>('reminders', 'defer', { entries, until }) });
}

/** Den ganzen Plan leeren (Konto weg, Profil gewechselt). */
export async function clearAllReminders(): Promise<void> {
  await write((store) => { store.clear(); });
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
  await cardsFirst();
  const stale = askDay<string[]>('reminders', 'prune', { all, cutoff });
  if (stale.length === 0) return;
  await removeReminders(stale);
}

// ── Wem gehört der Plan? (2944d #5) ─────────────────────────────────────────
//
// Die Datenbank ist eine je Gerät, die Profile wechseln darunter. Ohne Merker
// klingelte nach dem Wechsel A→B der Plan von A weiter — und im Browser gingen
// A's Feuer-Zeitpunkte unter B's Geräte-Kennung an den Server, der damit zwei
// getrennte Identitäten verknüpfen könnte. Der Merker sagt, welche Identität den
// Plan geschrieben hat; er reist bewusst NICHT mit dem Profil (siehe
// `NON_PROFILE_SCOPED_KEYS` in profiles.ts), sonst zeigte er nach dem Wechsel
// auf B, obwohl der Plan noch A gehört.

export const REMINDER_PLAN_OWNER_KEY = localKey('aregoland_reminder_plan_owner', {
  stays: 'device',
  why: 'Welche Identität den Erinnerungs-Plan in der IndexedDB dieses Geräts geschrieben hat — beim Profil-Wechsel wird ein fremder Plan geräumt.',
});

/** Wer hat den Plan geschrieben? `null` = noch nie gemerkt (Bestand). */
export function readReminderPlanOwner(): string | null {
  return readLocal(REMINDER_PLAN_OWNER_KEY);
}

export function writeReminderPlanOwner(ownerId: string): void {
  writeLocal(REMINDER_PLAN_OWNER_KEY, ownerId);
}

let planClaim: Promise<boolean> | null = null;

/** Läuft gerade eine Übernahme? Dann erst nach ihr lesen/schreiben — sonst
 *  räumte sie einen gerade für das neue Profil geschriebenen Eintrag mit weg. */
async function awaitPlanClaim(): Promise<void> {
  const p = planClaim;
  if (p) await p.catch(() => false);
}

/**
 * Den Plan für diese Identität beanspruchen (Start jeder Sitzung, 2944d #5).
 *
 *  - Merker fehlt (Bestand vor diesem Stand) → übernehmen, nichts räumen: der
 *    Plan kann ebenso gut dieser Identität gehören, und das Neu-Planen beim Start
 *    schreibt ihn ohnehin frisch.
 *  - Merker nennt dieselbe Identität → nichts zu tun.
 *  - Merker nennt eine ANDERE Identität (Profil-Wechsel) → den ganzen Plan
 *    räumen, dann übernehmen. Der Aufrufer plant danach neu und spiegelt.
 *
 * @returns true, wenn ein fremder Plan geräumt wurde.
 */
export function claimReminderPlan(ownerId: string): Promise<boolean> {
  if (!ownerId) return Promise.resolve(false);
  const run = (async () => {
    const owner = readReminderPlanOwner();
    await cardsFirst();
    const how = askDay<'none' | 'same' | 'take' | 'clear'>('reminders', 'claim', { owner, ownerId });
    if (how === 'same' || how === 'none') return false;
    let cleared = false;
    if (how === 'clear') {
      cleared = await write((store) => { store.clear(); });
      // Räumen ging nicht → Merker NICHT umschreiben, der nächste Start
      // versucht es erneut (sonst gälte der fremde Plan als eigener).
      if (!cleared) return false;
    }
    writeReminderPlanOwner(ownerId);
    return cleared;
  })();
  planClaim = run;
  void run.finally(() => { if (planClaim === run) planClaim = null; });
  return run;
}
