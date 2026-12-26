/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from "workbox-precaching";
// Nur die reinen Ziel-Helfer — sie fassen kein `window` an und laufen darum auch
// hier im Worker. Der Rest des Moduls (Empfangsseite) fällt beim Bauen weg.
import {
  coarseWakeTarget,
  targetForWakeupKind,
  targetFromReminderId,
  encodeNotificationTarget,
  NOTIFICATION_TARGET_FRAGMENT,
  type NotificationTarget,
} from "@/app/lib/notification-target";
// Nur die Verabredung, kein Rumpf: die Datei hat keine eigenen Abhängigkeiten
// und trägt darum nichts in den Worker hinein (siehe Kopf dort).
// 2958: the notification texts — one table with the page and the Android shell,
// no imports of its own.
import {
  NOTIF_TEXT_DEFAULTS,
  withGermanFallback,
  fillNotifText,
  type NotifTexts,
} from "@/app/lib/notif-text-table";
import {
  STREAM_URL_PREFIX,
  STREAM_RANGE_MESSAGE,
  STREAM_ANSWER_TIMEOUT_MS,
  type StreamAnswer,
  type StreamHeadAnswer,
} from "@/app/lib/space-download-stream-protocol";
// Reine Rechnung ohne Abhängigkeiten: Ende der laufenden Ruhezeit (2944d #10).
import { quietEndAt, quietReminderAction } from "@/app/lib/reminder-quiet";
// 3347l: a button answer goes to the window that takes it (reply port).
import { handAnswerToApp } from "@/app/lib/contact-request-answer-route";
// 3495cd: the chat tags of a wake-up against the muted chats — pure hashing.
import { wakeOnlyMuted } from "@/app/lib/signal/wake-chat-tag";
import { callRoomAllowed, readCallContacts, type CallContactsLite } from "./sw-call-gate";

declare const self: ServiceWorkerGlobalScope;

// 5526i: the same worker also runs as a house's push registration
// (`/house-push/<house>/`, house-push.ts) — a browser holds one push
// subscription per registration, and a house's node wakes with its own key.
// That instance serves no page; it only takes the node's wakes. It runs no
// reminder pass (the app's own worker does — twice would ring twice), and a
// wake without a kind is a house wake (`space`, „Neues aus dem Haus").
const HOUSE_PUSH_WORKER = new URL(self.registration.scope).pathname.startsWith("/house-push/");

// ── Navigation Routing: domain-aware ─────────────────────────────────────────
// aregoland.de (public website): Netz holt public.html via nginx — kein SW-Intercept.
// dev.aregoland.de (App): Netz-first, offline-Fallback auf gecachte /index.html.
//
// Timeout am Netz-Versuch (Frieren beim Öffnen): Ein halbtoter Socket direkt
// nach dem Android-Aufwachen kann weder auflösen noch scheitern — ohne Timeout
// hinge die GANZE Navigation daran, und der Nutzer säße hinter dem Vollbild-
// Boot-Splash ohne Ausweg. Nach Ablauf entscheidet der Cache-Fallback.
const NAV_FETCH_TIMEOUT_MS = 8_000;

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  if (self.location.hostname === 'aregoland.de') return;
  event.respondWith(
    (async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), NAV_FETCH_TIMEOUT_MS);
      try {
        return await fetch(event.request, { signal: ctrl.signal });
      } catch {
        // ignoreSearch: der Precache legt index.html mit Revisions-Query ab
        // (__WB_REVISION__) — der exakte Match würde daran vorbeigreifen.
        const cached = await caches.match('/index.html', { ignoreSearch: true });
        return cached ?? Response.error();
      } finally {
        clearTimeout(timer);
      }
    })()
  );
});

// ── Regal-Strom: Bereichs-Server für gebundene Inhalte (1215b) ──────────────
//
// Ein gebundener Eintrag liegt in Stücken (Card 6.94/6.95). Damit ein Film
// SOFORT an jede Stelle springen kann, statt erst ganz geladen zu werden,
// beantwortet dieser Worker eine gewöhnliche Adresse (`/__regal/<Kennung>`) wie
// ein Datei-Server: mit `Range`, `206` und `Accept-Ranges`.
//
// ER WEISS DABEI NICHTS. Weder Schlüssel noch Stücke noch welcher Eintrag
// gemeint ist — er fragt die Seite „gib mir Byte X bis Y" und reicht durch, was
// zurückkommt. Der Klartext entsteht in der Seite und endet dort (**S16**);
// ist die Seite zu oder die Adresse zurückgenommen, gibt es nichts mehr.
//
// Der Rumpf wird STÜCKWEISE nachgezogen (`pull`): ein Abspieler fragt gern
// `bytes=0-`, und ohne das läge die ganze Datei wieder am Stück im Speicher.

/** Eine Frage an die Seite stellen und auf ihre Antwort warten. */
async function askClient(
  client: Client,
  ask: Record<string, unknown>,
): Promise<StreamAnswer | null> {
  return await new Promise<StreamAnswer | null>((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), STREAM_ANSWER_TIMEOUT_MS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve((event.data as StreamAnswer) ?? null);
    };
    try {
      client.postMessage({ type: STREAM_RANGE_MESSAGE, ...ask }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** Die Seite finden, die diese Anfrage gestellt hat (sonst irgendeine offene). */
async function clientForEvent(event: FetchEvent): Promise<Client | null> {
  if (event.clientId) {
    const direct = await self.clients.get(event.clientId);
    if (direct) return direct;
  }
  const all = await self.clients.matchAll({ type: 'window' });
  return all[0] ?? null;
}

async function serveRegalStream(event: FetchEvent, token: string): Promise<Response> {
  const client = await clientForEvent(event);
  if (!client) return new Response('', { status: 503 });
  const head = await askClient(client, {
    token,
    head: true,
    rangeHeader: event.request.headers.get('range'),
  });
  if (!head || !head.ok) {
    return new Response('', { status: (head && 'status' in head && head.status) || 404 });
  }
  const info = head as StreamHeadAnswer;
  let next = info.rangeStart + info.bytes.byteLength;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (info.bytes.byteLength > 0) controller.enqueue(new Uint8Array(info.bytes));
      if (next > info.rangeEnd) controller.close();
    },
    async pull(controller) {
      if (next > info.rangeEnd) { controller.close(); return; }
      const more = await askClient(client, { token, start: next, end: info.rangeEnd });
      if (!more || !more.ok || !('bytes' in more)) {
        controller.error(new Error('regal_stream_gone'));
        return;
      }
      const part = new Uint8Array(more.bytes);
      if (part.byteLength === 0) { controller.close(); return; }
      next += part.byteLength;
      controller.enqueue(part);
      if (next > info.rangeEnd) controller.close();
    },
  });
  const headers = new Headers({
    'Content-Type': info.mimeType || 'application/octet-stream',
    'Content-Length': String(info.rangeEnd - info.rangeStart + 1),
    'Accept-Ranges': 'bytes',
    // Der Inhalt gehört zum Konto und lebt nur, solange die Seite offen ist —
    // er hat in keinem Zwischenspeicher etwas verloren (**S16**).
    'Cache-Control': 'no-store',
  });
  if (info.status === 206) {
    headers.set('Content-Range', `bytes ${info.rangeStart}-${info.rangeEnd}/${info.sizeBytes}`);
  }
  return new Response(stream, { status: info.status, headers });
}

self.addEventListener('fetch', (event) => {
  let url: URL;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(STREAM_URL_PREFIX)) return;
  const token = url.pathname.slice(STREAM_URL_PREFIX.length);
  if (!token) return;
  event.respondWith(serveRegalStream(event, token).catch(() => new Response('', { status: 503 })));
});

// ── Workbox Precaching ──────────────────────────────────────────────────────
cleanupOutdatedCaches();
// cleanURLs: false — verhindert, dass Workbox "/ " auf "/index.html" mappt.
// Ohne das wuerde Workbox auf aregoland.de die App statt public.html ausliefern.
precacheAndRoute(self.__WB_MANIFEST, { cleanURLs: false });

// ── Reminder Storage (IndexedDB) ────────────────────────────────────────────

interface ScheduledReminder {
  eventId: string;
  title: string;
  body: string;
  fireAt: number; // Unix ms
  /** Ursprünglicher Zeitpunkt einer in die Ruhezeit verschobenen Erinnerung. */
  deferredFrom?: number;
}

const DB_NAME = "aregoland_reminders";
const STORE_NAME = "reminders";

/**
 * Wie weit zurück eine verpasste Erinnerung noch gezeigt wird — derselbe Tag
 * wie beim lokalen Läufer (`reminder-runner.ts`). Älteres geht ungezeigt weg,
 * statt nach langer Pause als Flut zu kommen (2944d #8).
 */
const REMINDER_CATCH_UP_MS = 24 * 60 * 60_000;

// 2944d #16: EINE Verbindung statt einer je Zugriff (vorher nie geschlossen —
// das Löschen der Datenbank beim Konto-Löschen hing an ihnen). Sie geht bei
// `versionchange` sofort zu und wird beim nächsten Zugriff neu geöffnet.
let reminderDbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (reminderDbPromise) return reminderDbPromise;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "eventId" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try { db.close(); } catch { /* schon zu */ }
        if (reminderDbPromise === p) reminderDbPromise = null;
      };
      db.onclose = () => { if (reminderDbPromise === p) reminderDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
  reminderDbPromise = p;
  p.catch(() => { if (reminderDbPromise === p) reminderDbPromise = null; });
  return p;
}

async function saveReminder(reminder: ScheduledReminder): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put(reminder);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Mehrere Erinnerungen in einer Transaktion eintragen (Ruhezeit-Verschiebung). */
async function saveReminders(reminders: ScheduledReminder[]): Promise<void> {
  if (reminders.length === 0) return;
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  for (const r of reminders) store.put(r);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteReminder(eventId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).delete(eventId);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Delete every reminder whose eventId starts with `prefix`. Used to cancel all
 * occurrence- and index-suffixed reminders of one source (recurring event,
 * birthday across years, time block across weekdays) without the caller knowing
 * how many were scheduled.
 */
async function deleteRemindersByPrefix(prefix: string): Promise<void> {
  const all = await getAllReminders();
  const matching = all.filter((r) => r.eventId.startsWith(prefix));
  if (matching.length === 0) return;
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  for (const r of matching) store.delete(r.eventId);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getDueReminders(): Promise<ScheduledReminder[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readonly");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const now = Date.now();
      resolve((req.result as ScheduledReminder[]).filter((r) => r.fireAt <= now));
    };
    req.onerror = () => reject(req.error);
  });
}

async function getAllReminders(): Promise<ScheduledReminder[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readonly");
  return new Promise((resolve, reject) => {
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result as ScheduledReminder[]);
    req.onerror = () => reject(req.error);
  });
}

// ── Ruhezeiten / „Nicht stören" (Aufgabe 446f) ──────────────────────────────
//
// Der Client (quiet-hours.ts) spiegelt die aktuell scharfen Fenster per
// postMessage hierher; sie liegen in einer eigenen kleinen IndexedDB, damit der
// Push-Handler sie auch ohne offene App lesen kann. Inhaltsfrei — nur Start-/
// End-Uhrzeit + Wochentage (0 = Mo … 6 = So), keine Kontakte. Läuft gerade ein
// Fenster, wird die inhaltsfreie Nachrichten-Benachrichtigung unterdrückt.

interface QuietWindowLite { start: string; end: string; days: number[] }

const QH_DB_NAME = "aregoland_quiet_hours";
const QH_STORE = "windows";
const QH_KEY = "current";

function openQhDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QH_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QH_STORE)) db.createObjectStore(QH_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveQuietWindows(windows: QuietWindowLite[]): Promise<void> {
  const db = await openQhDB();
  const tx = db.transaction(QH_STORE, "readwrite");
  tx.objectStore(QH_STORE).put(windows, QH_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadQuietWindows(): Promise<QuietWindowLite[]> {
  try {
    const db = await openQhDB();
    const tx = db.transaction(QH_STORE, "readonly");
    return await new Promise((resolve, reject) => {
      const req = tx.objectStore(QH_STORE).get(QH_KEY);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

function qhTimeToMinutes(t: string): number {
  const [h, m] = (t ?? "").split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function isQuietWindowActive(w: QuietWindowLite, now: Date): boolean {
  if (!w.days || w.days.length === 0) return false;
  const start = qhTimeToMinutes(w.start);
  const end = qhTimeToMinutes(w.end);
  if (start === end) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const jsDay = now.getDay();
  const today = jsDay === 0 ? 6 : jsDay - 1;
  const yesterday = (today + 6) % 7;
  if (start < end) return w.days.includes(today) && mins >= start && mins < end;
  return (w.days.includes(today) && mins >= start) || (w.days.includes(yesterday) && mins < end);
}

async function isQuietNow(): Promise<boolean> {
  const windows = await loadQuietWindows();
  const now = new Date();
  return windows.some((w) => isQuietWindowActive(w, now));
}

// ── Master-Schalter der Benachrichtigungen (448aj) ───────────────────────────
// Die Seite spiegelt push/messages/calls/sounds und den Erinnerungs-Titel-
// Schalter hierher (IndexedDB), damit der Push-Handler sie auch ohne offene App
// liest. Web-Push verlangt zu JEDEM Push
// eine sichtbare Notification (userVisibleOnly) — anders als der native FCM-
// Dienst kann der SW eine Benachrichtigung also nicht ganz verschlucken. Ist ein
// Typ abgeschaltet, zeigt er deshalb eine STILLE, generische Meldung statt der
// Anruf-/Nachrichten-Variante. Inhaltsfrei — nur vier Wahr/Falsch-Werte.

interface NotifPrefsLite {
  push: boolean; messages: boolean; calls: boolean; sounds: boolean;
  // 746 (B5): Per-Typ-Schalter für die Hintergrund-Anzeige.
  contact: boolean; calendar: boolean; task: boolean; list: boolean;
  // 873f: weitere Per-Typ-Schalter — Datei, Kreis-Moment, Familie, Haus/Raum,
  // Erinnerung.
  files: boolean; moments: boolean; family: boolean; spaces: boolean; reminders: boolean;
  /** 5562: a Nest's „Braucht deine Aufmerksamkeit" (wake kind `nest`, category of 5561). */
  nest: boolean;
  /** Does the reminder name what it is for? The page mirrors it, set by age (6242) — see notif-settings.ts. */
  reminderTitle: boolean;
}

const NP_DB_NAME = "aregoland_notif_prefs";
const NP_STORE = "prefs";
const NP_KEY = "current";

const NP_DEFAULTS: NotifPrefsLite = {
  push: true, messages: true, calls: true, sounds: true,
  contact: true, calendar: true, task: true, list: true,
  files: true, moments: true, family: true, spaces: true, reminders: true,
  nest: true,
  // 6242: the worker does not know the account's age; until the page mirrors
  // the switch (every start), a reminder stays generic — fail closed.
  reminderTitle: false,
};

/**
 * 746 (B5) / 873f: Ist der Per-Typ-Schalter für diesen Weck-Typ an? Nachricht am
 * Nachrichten-Schalter; Datei/contact/calendar/task/list/moment/space/family/
 * reminder an ihrem eigenen; 'guardian' folgt (Legacy) dem Familien-Schalter;
 * alles übrige (sync/revoke/unbekannt) nur am Master.
 */
function notifTypeOn(p: NotifPrefsLite, kind: string | undefined): boolean {
  switch (kind) {
    case "message": return p.messages;
    case "file": return p.files;
    case "contact": return p.contact;
    case "calendar": return p.calendar;
    case "task": return p.task;
    case "list": return p.list;
    case "moment": return p.moments;
    case "space": return p.spaces;
    case "family": case "guardian": return p.family;
    case "reminder": return p.reminders;
    case "nest": return p.nest;
    default: return true;
  }
}

// ── Geräte-Sperre (1029) ────────────────────────────────────────────────────
// Ist das Gerät aus dem Konto entfernt worden, tut die App gar nichts mehr —
// auch der Service Worker nicht. Er lebt getrennt von der Seite, sieht den
// localStorage NICHT und feuert Erinnerungen auch bei zugemachtem Tab; ohne
// diesen Merker klingelte eine gesperrte App munter weiter. Die Seite schiebt
// den Stand bei jedem Start und bei jeder Änderung nach (`SET_DEVICE_LOCK`).
const DEVICE_LOCK_STORE_KEY = "deviceLock";

async function saveDeviceLock(locked: boolean): Promise<void> {
  const db = await openNpDB();
  const tx = db.transaction(NP_STORE, "readwrite");
  tx.objectStore(NP_STORE).put(locked, DEVICE_LOCK_STORE_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Im Zweifel NICHT gesperrt: ein kaputter Speicher darf niemanden aussperren. */
async function isDeviceLocked(): Promise<boolean> {
  try {
    const db = await openNpDB();
    const tx = db.transaction(NP_STORE, "readonly");
    return await new Promise((resolve, reject) => {
      const req = tx.objectStore(NP_STORE).get(DEVICE_LOCK_STORE_KEY);
      req.onsuccess = () => resolve(req.result === true);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return false;
  }
}

// ── Anruf-Erlaubnis (1654) ────────────────────────────────────────
// Wer anrufen DARF, entscheidet das Empfänger-Gerät (Aras 550n/550q) — am Handy
// tut das die native Hülle (CallContactsStore/AregolandFcmService), im Browser
// bis 1654 NIEMAND: der Anruf-Zweig unten las nur `data.room` und den eigenen
// Schalter des Nutzers. Ein Fremder, der die Arego-ID kannte, legte damit ohne
// jede Behauptung eine „Eingehender Anruf"-Meldung mit `requireInteraction` auf
// den GESPERRTEN Bildschirm (**S16**) und ließ die App die Leitung hochziehen
// (gemessen, Tester 1652c/1654d — auch beim Kind-Konto mit FSK 0).
//
// Der Worker sieht den localStorage nicht. Er bekommt darum denselben Satz
// gespiegelt, den die native Hülle bekommt (`computeCallContactsPayload`,
// native-call-gate.ts) — zwei Empfänger, EINE Quelle: die Verengung aus 1650
// wirkt hier automatisch mit, statt ein zweites Mal nachgezogen werden zu müssen.
// Inhaltsfrei: nur opake Paar-Raum-IDs, die ohnehin durchs Signaling laufen,
// plus das Fremd-Flag. Der Server erfährt davon nichts (**S2**) — und genau
// darum trägt der server-seitige Weg aus 1197 (Sperr-Liste) hier NICHT.
const CALL_CONTACTS_STORE_KEY = "callContacts";
/** 3495cd: the keys of the muted chats (`muted-wake-mirror.ts`) — pair rooms and group ids. */
const MUTED_CHATS_STORE_KEY = "mutedChats";

async function saveMutedChats(keys: string[]): Promise<void> {
  const db = await openNpDB();
  const tx = db.transaction(NP_STORE, "readwrite");
  tx.objectStore(NP_STORE).put(keys, MUTED_CHATS_STORE_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** 3495cd: does this wake-up name only muted chats? A broken store answers no. */
async function wakeIsMutedOnly(nonce: unknown, tags: unknown): Promise<boolean> {
  if (typeof nonce !== "string" || typeof tags !== "string") return false;
  try {
    const db = await openNpDB();
    const tx = db.transaction(NP_STORE, "readonly");
    const keys: unknown = await new Promise((resolve, reject) => {
      const req = tx.objectStore(NP_STORE).get(MUTED_CHATS_STORE_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!Array.isArray(keys)) return false;
    return await wakeOnlyMuted(nonce, tags.split(".").filter(Boolean), keys.filter((k): k is string => typeof k === "string"));
  } catch {
    return false;
  }
}

// 6259 (Regel 146): a content wake-up that found no window at all is kept, so
// the page that opens later — also without a tap on the notice — wakes the
// sender back (`delivery-wake.ts`), as the Android shell's PendingWakeStore
// does. Before, nothing was kept: the message came only when the sender opened
// their app. Content-free: kind, the pair room (already in the push), the time.
// Seven days (the sender's trying and the Nest's hold), at most 24; the silent
// kinds wake nobody back and are not kept.
const PENDING_WAKES_STORE_KEY = "pendingWakes";
const PENDING_WAKE_TTL_MS = 7 * 24 * 60 * 60_000;
const PENDING_WAKE_MAX = 24;
const PENDING_WAKE_SILENT = new Set(["deliver", "revoke", "sync", "seen"]);
interface PendingWake { kind: string; room: string; at: number }

async function readPendingWakes(db: IDBDatabase): Promise<PendingWake[]> {
  const tx = db.transaction(NP_STORE, "readonly");
  const raw: unknown = await new Promise((resolve, reject) => {
    const req = tx.objectStore(NP_STORE).get(PENDING_WAKES_STORE_KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const now = Date.now();
  return (Array.isArray(raw) ? raw : []).filter((e): e is PendingWake =>
    !!e && typeof e.kind === "string" && typeof e.room === "string" && typeof e.at === "number" && now - e.at <= PENDING_WAKE_TTL_MS);
}

async function writePendingWakes(db: IDBDatabase, list: PendingWake[]): Promise<void> {
  const tx = db.transaction(NP_STORE, "readwrite");
  tx.objectStore(NP_STORE).put(list, PENDING_WAKES_STORE_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function keepPendingWake(kind: unknown, room: unknown): Promise<void> {
  if (typeof kind !== "string" || PENDING_WAKE_SILENT.has(kind) || typeof room !== "string" || !room) return;
  try {
    const db = await openNpDB();
    const list = await readPendingWakes(db);
    list.push({ kind, room, at: Date.now() });
    await writePendingWakes(db, list.slice(-PENDING_WAKE_MAX));
  } catch {
    /* keeping is extra — never fail the wake-up on it */
  }
}

/** Hands the kept wake-ups to the page that asks and forgets them. */
async function takePendingWakes(): Promise<PendingWake[]> {
  try {
    const db = await openNpDB();
    const list = await readPendingWakes(db);
    await writePendingWakes(db, []);
    return list;
  } catch {
    return [];
  }
}

async function saveCallContacts(contacts: CallContactsLite): Promise<void> {
  const db = await openNpDB();
  const tx = db.transaction(NP_STORE, "readwrite");
  tx.objectStore(NP_STORE).put(contacts, CALL_CONTACTS_STORE_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Darf ein Anruf-Wecksignal für diesen Raum durch?
 *
 * Wort für Wort dieselbe Rechnung wie `CallContactsStore.resolveIncoming` in der
 * nativen Hülle, EINSCHLIESSLICH ihres Fail-Open, wenn noch nie gespiegelt wurde
 * (dort `configured`): Seite und Worker werden zwar zusammen ausgeliefert, aber
 * ein Worker übernimmt sofort (`skipWaiting`), während ein offener Tab noch die
 * alte Seite von vor 1654 fährt — die spiegelt nicht und das Gerät wäre bis zum
 * nächsten Laden für JEDEN Anruf taub, auch für den eigenen Verwalter. Ein
 * kaputter Speicher darf ebenso wenig aussperren (gleiche Linie wie
 * {@link isDeviceLocked}).
 *
 * WIE LANG DAS FENSTER IST — gemessen, weil „ein Seitenaufbau lang" hier stand und
 * sich wie „gleich vorbei" liest: es endet beim NÄCHSTEN Seitenaufbau, und der
 * kommt nicht von selbst. Der Spiegel stammt aus dem Seiten-Code
 * (`setupNativeCallContactsSync`, hängt an der Identität); der Worker läuft
 * unabhängig davon weiter und bekommt Push auch, wenn gar keine Seite läuft. Bei
 * einer installierten PWA, die zu ist, ist das Fenster also so lang, wie der
 * Nutzer sie nicht öffnet — Tage sind möglich. „Ein Seitenaufbau" zählt, was das
 * Fenster schließt; es sagt nichts darüber, wann das geschieht.
 *
 * Und es ist nicht dasselbe Fenster wie drüben, obwohl die Rechnung dieselbe ist:
 * `configured` liegt in SharedPreferences und überlebt das App-Update, ein Gerät,
 * das seit 550q einmal gespiegelt hat, fällt nie wieder zurück. Hier ist der
 * Speicher NEU — jedes Bestands-Gerät geht einmal hindurch.
 *
 * Kein Fail-Open dagegen, sobald der Satz einmal da ist: ein LEERER Raum-Satz ist
 * die richtige Antwort und kein Notfall (**S12** — kein „wenn der Topf leer ist,
 * nimm doch alles", siehe native-call-gate.ts).
 */
async function isCallRoomAllowed(room: string, groupRing = false): Promise<boolean> {
  let stored: CallContactsLite | undefined;
  try {
    const db = await openNpDB();
    const tx = db.transaction(NP_STORE, "readonly");
    stored = await new Promise((resolve, reject) => {
      const req = tx.objectStore(NP_STORE).get(CALL_CONTACTS_STORE_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return true;
  }
  if (!stored || !Array.isArray(stored.rooms)) return true; // nie gespiegelt
  // 5444: the rule is the core's; `callRoomAllowed` is its
  // adapter (3509p: a group room admits only a group ring).
  return callRoomAllowed(stored, room, groupRing);
}

function openNpDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NP_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(NP_STORE)) db.createObjectStore(NP_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveNotifPrefs(prefs: NotifPrefsLite): Promise<void> {
  const db = await openNpDB();
  const tx = db.transaction(NP_STORE, "readwrite");
  tx.objectStore(NP_STORE).put(prefs, NP_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadNotifPrefs(): Promise<NotifPrefsLite> {
  try {
    const db = await openNpDB();
    const tx = db.transaction(NP_STORE, "readonly");
    return await new Promise((resolve, reject) => {
      const req = tx.objectStore(NP_STORE).get(NP_KEY);
      req.onsuccess = () => resolve({ ...NP_DEFAULTS, ...(req.result ?? {}) });
      req.onerror = () => reject(req.error);
    });
  } catch {
    return { ...NP_DEFAULTS };
  }
}

// ── Notification texts (2958) ───────────────────────────────────────────────
// The page pushes the texts of its current language (`SET_NOTIF_TEXTS`); the
// worker builds its notifications from them while the app is closed. Nothing
// pushed yet, a key missing or a broken store → the German defaults.
const NOTIF_TEXTS_STORE_KEY = "notifTexts";

async function saveNotifTexts(texts: unknown): Promise<void> {
  const db = await openNpDB();
  const tx = db.transaction(NP_STORE, "readwrite");
  tx.objectStore(NP_STORE).put(texts, NOTIF_TEXTS_STORE_KEY);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadNotifTexts(): Promise<NotifTexts> {
  try {
    const db = await openNpDB();
    const tx = db.transaction(NP_STORE, "readonly");
    const stored = await new Promise<unknown>((resolve, reject) => {
      const req = tx.objectStore(NP_STORE).get(NOTIF_TEXTS_STORE_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return withGermanFallback(stored);
  } catch {
    return { ...NOTIF_TEXT_DEFAULTS };
  }
}

/** Darf dieser Ursprung System-Meldungen zeigen? Unbekannt zählt als ja. */
function canShowNotifications(): boolean {
  try {
    return typeof Notification === "undefined" || Notification.permission === "granted";
  } catch {
    return true;
  }
}

// ── Fire Due Reminders ──────────────────────────────────────────────────────

async function fireDueReminders(): Promise<number> {
  // 1029: Gesperrtes Gerät → keine Erinnerungen. Anders als beim abgeschalteten
  // Schalter darunter wird hier NICHTS aus dem Plan geräumt: die Sperre nimmt dem
  // Gerät die Funktion, sie soll ihm nicht die Termine wegwerfen. Nach dem
  // Aufsperren räumt der normale Abgleich die längst vergangenen weg.
  if (await isDeviceLocked()) return 0;
  const due = await getDueReminders();
  if (due.length === 0) return 0;
  const prefs = await loadNotifPrefs();
  // 873f: Erinnerungs-Schalter (+ Master) aus → fällige Erinnerungen still
  // verwerfen: NICHT anzeigen, aber trotzdem aus dem Plan räumen, sonst stauen
  // sie sich und feuern beim Wieder-Einschalten verspätet nach.
  const remindersOn = prefs.push !== false && prefs.reminders !== false;
  if (!remindersOn) {
    for (const reminder of due) await deleteReminder(reminder.eventId);
    return 0;
  }
  // 2944d #11: Ohne Melde-Erlaubnis kann hier nichts erscheinen. Den Plan dann
  // LIEGEN lassen — die offene App meldet das Fällige als Hinweis in der App
  // (`reminder-runner.ts`). Vorher wurde gelöscht, und es kam gar nichts.
  if (!canShowNotifications()) return 0;
  const now = Date.now();
  // 2944d #8: Zu Altes (nach langer Pause) ungezeigt wegräumen — wie der Läufer.
  const stale = due.filter((r) => r.fireAt < now - REMINDER_CATCH_UP_MS);
  for (const reminder of stale) await deleteReminder(reminder.eventId);
  const show = due.filter((r) => r.fireAt >= now - REMINDER_CATCH_UP_MS);
  if (show.length === 0) return 0;
  // 2944d #8/#10 (Entscheidung Aras): dieselbe Ruhezeit wie überall. Eine
  // Erinnerung in der Ruhezeit wird ans ENDE der Ruhezeit verschoben, nicht
  // verworfen; der Abgleich meldet dem Server danach den neuen Zeitpunkt.
  const quietEnd = quietEndAt(await loadQuietWindows(), now);
  // Only an open window can tell the server the new time; with the app closed
  // the server never wakes for it again, so it is shown now, silently.
  const windows = quietEnd !== null
    ? await self.clients.matchAll({ type: "window", includeUncontrolled: true }).catch(() => [])
    : [];
  const quietAction = quietReminderAction(quietEnd, windows.length > 0);
  if (quietAction === "defer" && quietEnd !== null) {
    await saveReminders(show.map((r) => ({
      ...r,
      fireAt: quietEnd,
      deferredFrom: typeof r.deferredFrom === "number" ? r.deferredFrom : r.fireAt,
    })));
    await notifyOpenClients({ type: "reminders-deferred" }).catch(() => false);
    return 0;
  }
  // Does the notification name what it reminds of? Default by age since 6242
  // (ON from FSK 18, OFF below); the switch decides, then it holds. The switch
  // holds here exactly as in the native shell and the PC app.
  const named = prefs.reminderTitle;
  const texts = await loadNotifTexts();
  let shown = 0;
  for (const reminder of show) {
    try {
      await self.registration.showNotification(named ? reminder.title : texts.wakeup_text_reminder, {
        ...(named ? { body: reminder.body } : {}),
        icon: "/favicon.ico",
        badge: "/pwa-192x192.png",
        ...(quietAction === "show-silent" ? { silent: true } : {}),
        tag: `reminder-${reminder.eventId}`,
        // Ziel für den Tap: aus der Reminder-Kennung REIN LOKAL abgeleitet (sie
        // trägt Typ und Tag) — sie stammt aus unserem eigenen IndexedDB, nie aus
        // dem Push. Führt in den Alltag auf den Tag, bei einem Termin zusätzlich
        // ins Detail. Hängt NICHT am Schalter: Der regelt nur, was auf dem
        // Sperrbildschirm LESBAR ist — wohin der Tap führt, sieht dort niemand.
        data: { type: "reminder", target: targetFromReminderId(reminder.eventId) },
      });
    } catch {
      // 2944d #11: Nicht gezeigt → NICHT löschen. Die nächste Runde (oder die
      // offene App) versucht es erneut; nach dem Nachhol-Tag geht es weg.
      continue;
    }
    shown++;
    await deleteReminder(reminder.eventId);
  }
  // Nur ANGEZEIGTE zählen, damit der Aufrufer bei 0 den neutralen
  // userVisibleOnly-Ersatz zeigt statt zu glauben, es sei schon etwas sichtbar.
  return shown;
}

// Schedule a timer to fire the next upcoming reminder
let nextTimer: ReturnType<typeof setTimeout> | null = null;

async function scheduleNextCheck(): Promise<void> {
  if (nextTimer) clearTimeout(nextTimer);
  const all = await getAllReminders();
  if (all.length === 0) return;

  const now = Date.now();
  // 2943: a reminder that is already due fires NOW — before, a due one waited
  // for the timer of the next future one (up to 5 min, or for ever if the SW
  // went to sleep first) whenever a later reminder existed.
  if (all.some((r) => r.fireAt <= now)) await fireDueReminders();
  // Find the nearest future reminder
  const upcoming = all.filter((r) => r.fireAt > now).sort((a, b) => a.fireAt - b.fireAt);
  if (upcoming.length === 0) return;

  const delay = Math.min(upcoming[0].fireAt - now, 5 * 60 * 1000); // cap at 5min to survive SW lifecycle
  nextTimer = setTimeout(async () => {
    await fireDueReminders();
    await scheduleNextCheck();
  }, delay);
}

// ── Message Handler ─────────────────────────────────────────────────────────

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === "SCHEDULE_REMINDER") {
    const reminder: ScheduledReminder = data.reminder;
    event.waitUntil(
      saveReminder(reminder).then(() => scheduleNextCheck())
    );
  }

  if (data.type === "CANCEL_REMINDER") {
    event.waitUntil(
      deleteReminder(data.eventId).then(() => scheduleNextCheck())
    );
  }

  if (data.type === "CANCEL_REMINDER_PREFIX") {
    event.waitUntil(
      deleteRemindersByPrefix(data.prefix).then(() => scheduleNextCheck())
    );
  }

  // 6259: the starting page takes the wake-ups no window received.
  if (data.type === "TAKE_PENDING_WAKES") {
    const source = event.source as Client | null;
    event.waitUntil(takePendingWakes().then((list) => {
      for (const w of list) source?.postMessage({ type: "push-wakeup", kind: w.kind, room: w.room, replayed: true });
    }));
  }

  if (data.type === "CHECK_REMINDERS") {
    event.waitUntil(fireDueReminders().then(() => scheduleNextCheck()));
  }

  // 1261b: expliziter Trigger aus dem Client (applyVersionUpdate), falls eine
  // `waiting`-Instanz schon vorhanden ist. Der Install-Handler ruft skipWaiting
  // bereits automatisch — diese Nachricht ist die Belt-and-Suspenders-Variante
  // für den Fall, dass eine SW zwischen install und claim hängt.
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }

  // 1029: Riegel der Geräte-Sperre. Die Seite schickt ihn bei jedem Start und bei
  // jeder Änderung; der Worker legt ihn ab, weil er den localStorage nicht sieht
  // und auch bei zugemachter Seite feuern würde.
  if (data.type === "SET_DEVICE_LOCK") {
    event.waitUntil(saveDeviceLock(data.locked === true));
  }

  // 446f: Aktive Ruhezeit-Fenster cachen, damit der Push-Handler sie auch ohne
  // offene App lesen kann. `windows` ist ein JSON-String [{start,end,days}].
  if (data.type === "SET_QUIET_HOURS") {
    try {
      const parsed = JSON.parse(data.windows ?? "[]");
      event.waitUntil(saveQuietWindows(Array.isArray(parsed) ? parsed : []));
    } catch {
      /* ungültige Nutzlast — ignorieren */
    }
  }

  // 1654: Erlaubte Anruf-Räume + Fremd-Flag cachen — derselbe Satz, den die
  // native Hülle bekommt (`computeCallContactsPayload`). `contacts` ist ein
  // JSON-String { allowStrangers, rooms }.
  if (data.type === "SET_CALL_CONTACTS") {
    try {
      const parsed = JSON.parse(data.contacts ?? "{}");
      event.waitUntil(saveCallContacts(readCallContacts(parsed)));
    } catch {
      /* ungültige Nutzlast — ignorieren */
    }
  }

  // 3495cd: the keys of the muted chats — `muted` is a JSON string {keys: [...]}.
  if (data.type === "SET_MUTED_CHATS") {
    try {
      const parsed = JSON.parse(data.muted ?? "{}");
      const keys = Array.isArray(parsed.keys) ? parsed.keys.filter((k: unknown) => typeof k === "string") : [];
      event.waitUntil(saveMutedChats(keys));
    } catch {
      /* ungültige Nutzlast — ignorieren */
    }
  }

  // 2958: Notification texts of the page's language. `texts` is a JSON string
  // keyed like NOTIF_TEXT_TABLE; stored as sent, filtered when read.
  if (data.type === "SET_NOTIF_TEXTS") {
    try {
      const parsed = JSON.parse(data.texts ?? "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        event.waitUntil(saveNotifTexts(parsed));
      }
    } catch {
      /* ungültige Nutzlast — ignorieren */
    }
  }

  // 448aj: Master-Schalter der Benachrichtigungen cachen (push/messages/calls/
  // sounds), damit der Push-Handler sie auch ohne offene App lesen kann.
  // `prefs` ist ein JSON-String { push, messages, calls, sounds }.
  if (data.type === "SET_NOTIF_PREFS") {
    try {
      const parsed = JSON.parse(data.prefs ?? "{}");
      event.waitUntil(saveNotifPrefs({
        push: parsed.push !== false,
        messages: parsed.messages !== false,
        calls: parsed.calls !== false,
        sounds: parsed.sounds !== false,
        contact: parsed.contact !== false,
        calendar: parsed.calendar !== false,
        task: parsed.task !== false,
        list: parsed.list !== false,
        files: parsed.files !== false,
        moments: parsed.moments !== false,
        family: parsed.family !== false,
        spaces: parsed.spaces !== false,
        reminders: parsed.reminders !== false,
        nest: parsed.nest !== false,
        // 6176/6242: the page sends the value it reads (by age, or the
        // stored choice); only an explicit `false` hides the name.
        reminderTitle: parsed.reminderTitle !== false,
      }));
    } catch {
      /* ungültige Nutzlast — ignorieren */
    }
  }
});

// ── Lifecycle Events ────────────────────────────────────────────────────────

// Activate new service worker immediately instead of waiting for all tabs to close.
// Without this, users keep getting old cached content until every tab is closed.
self.addEventListener("install", () => {
  self.skipWaiting();
});

/**
 * 3382bc: the longest the activation waits for the reminder pass.
 *
 * While a worker is ACTIVATING, every fetch of the pages it controls waits
 * for it (Service Worker spec, „Handle Fetch"). The pass reads IndexedDB and
 * shows notifications — any step of it that does not settle would keep the
 * worker „activating" and every page it controls without its scripts. The
 * pass goes on after this bound; it only no longer holds the pages.
 * (Built while chasing the WebKit reload hang of the full check 3382; that
 * hang turned out NOT to be this — Playwright WebKit ran without any worker,
 * 3382bh — but the bound stands on its own.)
 */
const ACTIVATE_REMINDER_BOUND_MS = 3_000;

async function activateWorker(): Promise<void> {
  await self.clients.claim();
  if (HOUSE_PUSH_WORKER) return;
  const pass = (async () => {
    await fireDueReminders();
    await scheduleNextCheck();
  })().catch(() => {});
  await Promise.race([pass, new Promise<void>((done) => setTimeout(done, ACTIVATE_REMINDER_BOUND_MS))]);
}

self.addEventListener("activate", (event) => {
  event.waitUntil(activateWorker());
});

// ── Web-Push (VAPID) push event handler (350a) ───────────────────────────────
//
// Der Server schickt nur ein inhaltsfreies Wecksignal — { _t:'wakeup' } oder
// { _t:'call', room } (Datenschutz: kein Inhalt, keine Wer-mit-wem-Info an den
// Push-Vermittler). Inhalt/Details holt die App über unseren eigenen Kanal nach.
// Wegen userVisibleOnly MUSS jeder Push eine Notification zeigen.

async function notifyOpenClients(message: unknown): Promise<boolean> {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) client.postMessage(message);
  return clients.some((c) => c.visibilityState === "visible");
}

/**
 * 1654: Nur die Frage „ist ein Fenster SICHTBAR" — ohne etwas hineinzureichen.
 * Für einen Push, der die Seite gerade NICHT anstoßen darf (abgewiesener Anruf),
 * dessen sichtbare Reaktion aber weiterhin an derselben Bedingung hängt wie beim
 * durchgelassenen: eine sichtbare App IST die Reaktion (userVisibleOnly).
 */
async function hasVisibleClient(): Promise<boolean> {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return clients.some((c) => c.visibilityState === "visible");
}

/**
 * Die stille, NICHTSSAGENDE Meldung — userVisibleOnly verlangt eine sichtbare
 * Reaktion, auch wo es nichts zu zeigen gibt.
 *
 * 1654: EINE Stelle für beide Anruf-Abweisungen (abgeschalteter Anruf-Schalter
 * und nicht erlaubter Raum). Ständen sie doppelt da, driften sie beim nächsten
 * Anfassen auseinander — und der Unterschied wäre genau die Auskunft, die keiner
 * bekommen darf: „du stehst nicht in ihrer Liste". Wortgleich mit der Meldung
 * eines gewöhnlichen Weckrufs, damit auch DAS niemanden verrät.
 */
async function showQuietWakeup(texts: NotifTexts): Promise<void> {
  await self.registration.showNotification("Aregoland", {
    body: texts.sw_quiet_body,
    icon: "/favicon.ico",
    badge: "/pwa-192x192.png",
    tag: "wakeup",
    silent: true,
    data: { type: "wakeup" },
  });
}

/**
 * 956: Wie {@link notifyOpenClients}, aber die Antwort ist „hat es überhaupt ein
 * Fenster erreicht" statt „ist eins SICHTBAR". Für einen Anstoß, den auch ein
 * Fenster im Hintergrund ausführen kann (Warteschlange leeren), ist die
 * Sichtbarkeit die falsche Frage: Sie ist dann fast immer „nein", und wer daran
 * eine Meldung hängt, meldet sich beim Nutzer für etwas, das gerade lautlos
 * erledigt wird.
 */
async function pokeOpenClients(message: unknown): Promise<boolean> {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) client.postMessage(message);
  return clients.length > 0;
}

/**
 * 746 (B4): generischer, INHALTSFREIER Meldungstext je Weck-Typ (`kind`) — parallel
 * zur nativen Hülle (WakeupNotifier). Gibt null für Typen ohne eigene Meldung:
 * `sync` (stiller Geräte-Abgleich), `revoke` (Rückzug/Absage einer Freigabe — die
 * App holt die Rücknahme still nach, eine Meldung wäre für eine Löschung falsch)
 * und `reminder` (den rendert `fireDueReminders` aus dem lokalen IndexedDB-Titel)
 * sowie Unbekanntes → generischer Wakeup-Pfad.
 */
function wakeupKindBody(kind: string | undefined, texts: NotifTexts): string | null {
  switch (kind) {
    case "message": return texts.wakeup_text_message;
    case "file": return texts.wakeup_text_file;
    case "contact": return texts.wakeup_text_contact;
    case "calendar": return texts.wakeup_text_calendar;
    case "task": return texts.wakeup_text_task;
    case "list": return texts.wakeup_text_list;
    case "moment": return texts.wakeup_text_moment;
    case "space": return texts.wakeup_text_space;
    // 'family' ist kanonisch; 'guardian' läuft als Legacy-Synonym mit.
    case "family": return texts.wakeup_text_family;
    case "guardian": return texts.wakeup_text_guardian;
    // 5562: the Nest woke its owner's device (content-free, own account only).
    case "nest": return texts.wakeup_text_nest;
    // Bewusst still — NICHT zu einem sichtbaren Text „reparieren": der Weck-Ruf
    // gilt einer Rücknahme, der Eintrag verschwindet beim Empfänger.
    case "revoke": return null;
    default: return null;
  }
}

/**
 * Meldungstext für die TEST-Benachrichtigung. Wie {@link wakeupKindBody}, aber
 * ohne stille Typen: der Test soll immer etwas Sichtbares ergeben und den
 * geprüften Kanal benennen. `reminder` hat hier einen eigenen Text — im echten
 * Betrieb baut ihn `fireDueReminders` aus dem lokalen Termin, den es beim Test
 * nicht gibt. Wortgleich zur nativen Hülle (WakeupNotifier) und zu den
 * Typ-Namen der Einstellungs-Seite (test-notification.ts).
 */
function testKindBody(kind: string | undefined, texts: NotifTexts): string {
  if (kind === "reminder") return texts.wakeup_text_reminder;
  return wakeupKindBody(kind, texts) ?? texts.sw_test_fallback;
}

self.addEventListener("push", (event) => {
  let data: { _t?: string; room?: string; kind?: string; callType?: string; test?: boolean; quiet?: boolean; group?: boolean; cn?: string; ct?: string } = {};
  try {
    if (event.data) data = event.data.json();
  } catch {
    // Nutzlast leer/kein JSON — als generisches Wecksignal behandeln.
  }

  event.waitUntil((async () => {
    // 2958: the texts of the page's language, German where none were pushed.
    const texts = await loadNotifTexts();
    // 1029: Gesperrtes Gerät. Der Server kennt die Push-Anmeldung noch (abmelden
    // ginge nur über das Netz, und genau das ist zu), also kommen Wecksignale
    // weiter an — beantwortet wird keines: kein Anruf-Fenster, keine Erinnerung,
    // kein Nachzug der App. Web-Push verlangt trotzdem eine sichtbare Reaktion
    // (userVisibleOnly), darum die eine stille, inhaltsfreie Meldung, die sagt,
    // was Sache ist. Sie verrät nichts über den Anlass.
    if (await isDeviceLocked()) {
      await self.registration.showNotification(texts.sw_locked_title, {
        body: texts.sw_locked_body,
        icon: "/favicon.ico",
        badge: "/pwa-192x192.png",
        tag: "device-locked",
        silent: true,
        data: { type: "device-locked" },
      });
      return;
    }

    if (data._t === "callcancel") {
      // 424n: Anrufer hat aufgelegt, bevor angenommen wurde — die noch klingelnde
      // Anruf-Notification wegräumen. userVisibleOnly verlangt zwar normalerweise
      // eine sichtbare Notification, das Schließen einer bestehenden ist aber
      // ausgenommen.
      const room = typeof data.room === "string" ? data.room : "";
      const tag = room ? `call-${room}` : "call";
      const open = await self.registration.getNotifications({ tag });
      for (const n of open) n.close();
      await notifyOpenClients({ type: "push-call-cancel", room });
      return;
    }

    if (data._t === "callaccept") {
      // 666: Der Angerufene hat ANGENOMMEN, seine Leitung steht aber noch nicht
      // (Annehmen am gesperrten Gerät — die aufgetaute WebView braucht Sekunden
      // für Reconnect + Signal-Konvergenz). Die offene Anrufer-App informieren,
      // damit sie ihr Klingelfenster verlängert und das Offer weiter wiederholt.
      const room = typeof data.room === "string" ? data.room : "";
      const woke = await notifyOpenClients({ type: "push-call-accept", room });
      // 746 (B4): Ist keine App offen (der Anrufer ist normalerweise aktiv am
      // Wählen, aber nicht garantiert), verlangt userVisibleOnly dennoch eine
      // Notification — eine STILLE, generische zeigen, statt den Push formal zu
      // verschlucken (Browser können den SW sonst abstrafen).
      if (!woke) {
        await showQuietWakeup(texts);
      }
      return;
    }

    if (data._t === "callreject") {
      // 440an: Der Angerufene hat ABGELEHNT. Beim Anrufer eine ggf. noch offene
      // Anruf-Notification wegräumen und die offene App informieren, damit ihr
      // Wähl-/Klingel-Bildschirm sofort verstummt und „Anruf abgelehnt" zeigt —
      // ohne „versuch nochmal"-Toast. Schließen einer Notification ist von
      // userVisibleOnly ausgenommen.
      const room = typeof data.room === "string" ? data.room : "";
      const tag = room ? `call-${room}` : "call";
      const open = await self.registration.getNotifications({ tag });
      for (const n of open) n.close();
      await notifyOpenClients({ type: "push-call-reject", room });
      return;
    }

    if (data._t === "call") {
      const room = typeof data.room === "string" ? data.room : "";
      // 1654: BEZIEHUNGS-GATE, und zwar vor beiden Mündern — vor der Meldung UND
      // vor dem `push-call` an die Seite, das dort die Leitung zu diesem Raum
      // hochzieht (use-p2p-handlers.ts). Wer anrufen darf, entscheidet das
      // Empfänger-Gerät (Aras 550n/550q); der Vermittler gatet bewusst nicht.
      // Am Handy tut es die native Hülle seit 550q, im Browser bis hier niemand.
      if (!(await isCallRoomAllowed(room, data.group === true))) {
        // Kein `notifyOpenClients` — das wäre der zweite Mund. Die sichtbare
        // Reaktion, die userVisibleOnly verlangt, hängt trotzdem an derselben
        // Bedingung wie unten: eine sichtbare App zählt als Reaktion.
        // Was ein nicht sichtbares Fenster zu sehen bekommt, ist Wort für Wort
        // die Meldung des abgeschalteten Anruf-Schalters (`showQuietWakeup`) —
        // ein eigener Text wäre die Auskunft „du stehst nicht in ihrer Liste".
        if (!(await hasVisibleClient())) await showQuietWakeup(texts);
        return;
      }
      // Ist die App sichtbar offen, zeigt sie das eigene Klingel-Banner sobald der
      // Offer über den verschlüsselten Kanal ankommt — dann KEINE zusätzliche
      // System-Benachrichtigung (sonst doppelt: Toast + Banner). Nur bei nicht
      // sichtbarer App (Hintergrund/geschlossen) die native Notification zeigen.
      // Gleiche Regel wie beim Wecksignal unten; userVisibleOnly bleibt erfüllt,
      // weil eine sichtbare App als sichtbare Reaktion zählt.
      // 3509p: the page re-asks the gate — with the same group flag.
      const visible = await notifyOpenClients({ type: "push-call", room, ...(data.group === true ? { group: true } : {}) });
      if (!visible) {
        // 448aj: Anruf-Schalter prüfen. Hat der Nutzer Anrufe abgeschaltet,
        // KEINE Anruf-Benachrichtigung zeigen. Web-Push verlangt dennoch eine
        // sichtbare Reaktion (userVisibleOnly) — daher eine stille, generische
        // Meldung statt des Anruf-Banners.
        // 905x (Aras): NUR noch `calls`, NICHT mehr der Master `push` — ein
        // Anruf ist keine Benachrichtigung. Wer Meldungen abschaltet, bleibt
        // erreichbar. Gegenstück zur nativen Hülle (AregolandFcmService).
        const prefs = await loadNotifPrefs();
        if (!prefs.calls) {
          await showQuietWakeup(texts);
          return;
        }
        // 448ab: Anruf-Art aus dem Push lesen → Video-Anruf sichtbar machen.
        const isVideo = data.callType === "video";
        await self.registration.showNotification(
          isVideo ? texts.call_incoming_title_video : texts.call_incoming_title,
          {
          body: texts.sw_call_body,
          icon: "/favicon.ico",
          badge: "/pwa-192x192.png",
          tag: room ? `call-${room}` : "call",
          requireInteraction: true,
          silent: !prefs.sounds,
          data: { type: "call", room, ...(data.group === true ? { group: true } : {}) },
        });
      }
      return;
    }

    // 956: STILLER Rück-Weckruf „ich bin wach, schick jetzt" — die Gegenseite ist
    // gerade online und wartet auf unsere Sendung. Nur die App anstoßen (sie leert
    // ihre Warteschlange über den P2P-Kanal), NIE eine Meldung zeigen: Für uns gibt
    // es nichts Neues zu sehen, wir sollen nur endlich losschicken. Ist keine App
    // offen, verlangt userVisibleOnly dennoch eine Meldung — dann dieselbe stille,
    // NEUTRALE wie beim Abgleich-Weckruf darunter.
    if (data.kind === "deliver") {
      // Hier zählt „gibt es überhaupt ein Fenster", NICHT „ist eins sichtbar":
      // Ein Fenster im Hintergrund kann die Warteschlange sehr wohl leeren — und
      // genau das ist der Normalfall, wenn ein Rück-Weckruf kommt. Mit der
      // Sichtbarkeits-Frage (`notifyOpenClients`) sähe der ABSENDER bei fast
      // jedem Rück-Weckruf eine Meldung für seine EIGENE Nachricht.
      const reached = await pokeOpenClients({ type: "push-wakeup", kind: "deliver", room: data.room });
      if (!reached) {
        // Kein Fenster offen: Zustellen kann hier niemand (ein Service Worker
        // spricht kein WebRTC). userVisibleOnly verlangt trotzdem eine Meldung —
        // dann wenigstens eine, die die Wahrheit sagt.
        await self.registration.showNotification("Aregoland", {
          body: texts.sw_deliver_body,
          icon: "/favicon.ico",
          badge: "/pwa-192x192.png",
          tag: "wakeup",
          silent: true,
          data: { type: "wakeup" },
        });
      }
      return;
    }

    // 483g: STILLER Geräte-Abgleich-Weckruf (kind:'sync') — ein anderes EIGENES
    // Gerät meldet „komm online, gleich uns ab". Nur die offene/eingefrorene App
    // wecken (sie verbindet den device-sync-Kanal neu); KEINE Nachrichten-Meldung.
    // userVisibleOnly verlangt eine Notification, wenn keine App offen ist —
    // dann eine STILLE, generische zeigen (kein Ton, kein „Neue Nachricht").
    if (data.kind === "sync") {
      const woke = await notifyOpenClients({ type: "push-device-sync" });
      if (!woke) {
        await showQuietWakeup(texts);
      }
      return;
    }

    // 3495j: STILL wie 'sync' — ein anderes eigenes Gerät hat gelesen, und dort
    // ist nichts mehr ungelesen. Die groben Nachrichten-Meldungen dieses Geräts
    // gehen (Schließen ist von userVisibleOnly ausgenommen, wie beim
    // `callcancel`); die offene App gleicht ab und räumt ihre eigenen je Chat.
    if (data.kind === "seen") {
      for (const tag of ["message", "file"]) {
        const open = await self.registration.getNotifications({ tag });
        for (const n of open) n.close();
      }
      await notifyOpenClients({ type: "push-device-sync" });
      return;
    }

    // Test-Benachrichtigung: der Nutzer hat in den Einstellungen „Test senden"
    // gedrückt, und der Server hat den Weckruf ein paar Sekunden später an sein
    // EIGENES Gerät geschickt (nur dorthin erlaubt). Sie läuft denselben Weg wie
    // eine echte Meldung — heißt aber sichtbar „Test" und nennt den geprüften
    // Typ, damit niemand eine Nachricht sucht, die es nie gab. Bewusst VOR dem
    // normalen Weck-Pfad: keine fälligen Erinnerungen feuern, keinen P2P-Nachzug
    // anstoßen — der Test soll nur sich selbst prüfen.
    if (data.test) {
      // Offene App: sie meldet die Ankunft selbst (test-notification.ts) — dann
      // KEINE System-Meldung, genau wie bei einem echten Weckruf.
      const visibleNow = await notifyOpenClients({ type: "push-wakeup", kind: data.kind, test: true });
      if (!visibleNow) {
        const prefs = await loadNotifPrefs();
        const quiet = await isQuietNow();
        await self.registration.showNotification(texts.wakeup_test_title, {
          // Gezogen wird nur aus eingeschalteten Kategorien — der Typ steht
          // trotzdem dabei, damit der Nutzer sieht, welcher Kanal geprüft wurde.
          body: fillNotifText(texts.wakeup_test_body, testKindBody(data.kind, texts)),
          icon: "/favicon.ico",
          badge: "/pwa-192x192.png",
          // Eigener Tag: ein Test überschreibt nie eine echte Meldung.
          tag: "test-notification",
          silent: quiet || !prefs.sounds,
          // Tippen führt dorthin zurück, wo der Test gestartet wurde — so prüft
          // ein Test beides: kommt sie an UND führt das Antippen wohin.
          data: { type: "test", target: targetForWakeupKind("test") },
        });
      }
      return;
    }

    // Wecksignal (wakeup / unbekannt): kann eine fällige Kalender-Erinnerung
    // meinen (350b — der Server weckt zur Reminder-Zeit). Zuerst lokal fällige
    // Reminder aus dem IndexedDB feuern — Titel/Body kommen aus dem Gerät, nie
    // vom Push (Datenschutz 350a). Zusätzlich die offene App benachrichtigen,
    // damit sie über den eigenen verschlüsselten Kanal nachzieht (Nachrichten,
    // 350c/d). Nur wenn nichts sichtbar wurde (keine Erinnerung gefeuert, App
    // nicht offen) das generische Wecksignal zeigen — userVisibleOnly verlangt
    // eine Notification.
    // 5526i: a house's push registration fires no reminder and reads a keyless wake as the house's.
    if (HOUSE_PUSH_WORKER && typeof data.kind !== "string") data.kind = "space";
    const firedReminders = HOUSE_PUSH_WORKER ? 0 : await fireDueReminders();
    // 956: Weck-Typ und Paar-Raum mitgeben — damit weiß die offene App, WER sie
    // erreichen will, zieht genau diese Leitung hoch und weckt den Absender
    // zurück. Der Raum steht hier im Klartext, weil die Web-Push-Nutzlast nach
    // RFC 8291 für den Vermittler unlesbar verschlüsselt ist.
    // 5526f: `via: "house"` — the house's node woke this browser itself (its own VAPID key).
    const visible = await notifyOpenClients({ type: "push-wakeup", kind: data.kind, room: data.room, ...(HOUSE_PUSH_WORKER ? { via: "house" } : {}) });
    // 6259: no window at all took it — keep it for the next opening.
    if (!visible && !(await self.clients.matchAll({ type: "window", includeUncontrolled: true })).length) {
      await keepPendingWake(data.kind, data.room);
    }
    // App offen → sie baut die inhaltsreiche Meldung selbst (kein Doppel).
    if (!visible) {
      // 746 (B4): Ein TYP-markiertes Wecksignal (kind: message/file/contact/
      // calendar/task/list/guardian) bekommt seine eigene generische Meldung —
      // inhaltsfrei, wie die native Hülle (WakeupNotifier). Wichtig: das läuft
      // UNABHÄNGIG von `firedReminders`; vorher verschluckte eine gleichzeitig
      // fällige Erinnerung die Nachrichten-Meldung (`firedReminders === 0`-Gate).
      const typedBody = wakeupKindBody(data.kind, texts);
      if (typedBody) {
        // 446f/448aj/746: Master + Per-Typ-Schalter (B5) + Ruhezeit. Ist der Typ
        // (oder Push) aus, den Typ NICHT verraten — eine stille, NEUTRALE Meldung
        // zeigen (userVisibleOnly verlangt eine Notification, verschlucken geht
        // nicht). Sonst die Typ-Meldung; still bei Ruhezeit/Töne-aus.
        const prefs = await loadNotifPrefs();
        const typeOn = prefs.push && notifTypeOn(prefs, data.kind);
        // 3495cd: a message/file wake-up that names only muted chats is treated
        // like a switched-off type — the browser demands a notification, so the
        // silent neutral one, never „Neue Nachricht" with a sound.
        const mutedOnly = (data.kind === "message" || data.kind === "file") && await wakeIsMutedOnly(data.cn, data.ct);
        if (!typeOn || mutedOnly) {
          await showQuietWakeup(texts);
        } else {
          const quiet = await isQuietNow();
          // 1763: `quiet` vom Server — das Ziel hat im laufenden Fenster schon
          // genug Töne bekommen. Die Meldung steht trotzdem da, nur ohne Ton.
          const muted = quiet || !prefs.sounds || data.quiet === true;
          await self.registration.showNotification("Aregoland", {
            body: typedBody,
            icon: "/favicon.ico",
            badge: "/pwa-192x192.png",
            tag: typeof data.kind === "string" ? data.kind : "wakeup",
            silent: muted,
            // Grobes Ziel aus dem Weck-Typ — mehr weiß hier niemand (der Push
            // trägt keine Kennung). Führt auf die richtige Liste; den genauen
            // Chat/Termin kennt nur die App selbst — über die geblendeten
            // Chat-Kennzeichen des Weckrufs (7100).
            data: { type: data.kind, target: coarseWakeTarget(data.kind, data.cn, data.ct) },
          });
        }
      } else if (firedReminders === 0) {
        // Reiner Wakeup ohne Typ (und keine Erinnerung gefeuert): generischer
        // Wecktext, damit userVisibleOnly erfüllt ist. Feuerte schon eine
        // Erinnerung, ist die Pflicht damit erledigt — kein Doppel.
        await showQuietWakeup(texts);
      }
    }
  })());
});

// Abo-Rotation (350a): der Vermittler kann das Abo erneuern. Best-effort neu
// anlegen, damit der Endpoint nicht verwaist; die Server-Registrierung zieht die
// App beim nächsten Start nach (ensureWebPushSubscription findet das frische Abo).
self.addEventListener("pushsubscriptionchange", ((event: ExtendableEvent & {
  oldSubscription?: PushSubscription;
  newSubscription?: PushSubscription;
}) => {
  event.waitUntil((async () => {
    try {
      if (!event.newSubscription) {
        const appServerKey = event.oldSubscription?.options?.applicationServerKey ?? undefined;
        if (appServerKey) {
          await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: appServerKey,
          });
        }
      }
      await notifyOpenClients({ type: "push-subscription-changed" });
    } catch {
      // Best-effort — nächste App-Öffnung repariert das Abo.
    }
  })());
}) as EventListener);

// Tap auf eine Meldung: die App in den Vordergrund holen und sie an die Stelle
// führen, um die es ging (`target`, siehe notification-target.ts). Läuft die App
// schon, geht das Ziel per postMessage an sie; ist sie zu, muss es die Adresse
// tragen — `openWindow` kann keinen Payload mitgeben.
self.addEventListener("notificationclick", (event) => {
  const notifData = (event.notification.data ?? {}) as {
    type?: string;
    room?: string;
    target?: NotificationTarget;
    contactRequest?: { requestId?: unknown };
  };
  // 3328k: „Annehmen"/„Ablehnen" on a contact request's notification
  // (contact-request-notice.ts). The answer is the app's: a running app gets it
  // as a message and replaces (Annehmen) or closes (Ablehnen) the notification
  // itself, so it stays standing here. With the app closed the request opens —
  // the worker cannot answer alone.
  const requestId = notifData.contactRequest?.requestId;
  if ((event.action === "accept" || event.action === "reject") && typeof requestId === "string" && requestId) {
    const answer = event.action;
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
        // 3347l: only a window that TAKES the answer (the app's bridge says so
        // on the reply port) has it — a page without the listener does not.
        if (await handAnswerToApp(clients, { type: "contact-request-answer", requestId, answer })) return;
        event.notification.close();
        const url = notifData.target
          ? `/#${NOTIFICATION_TARGET_FRAGMENT}=${encodeURIComponent(encodeNotificationTarget(notifData.target))}`
          : "/";
        return self.clients.openWindow(url).then(() => undefined);
      })
    );
    return;
  }
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      // Den SICHTBAREN Client bevorzugen: bei mehreren offenen Fenstern soll das
      // Ziel dort landen, wo der Nutzer hinschaut — nicht im erstbesten aus der
      // Liste.
      const client =
        clients.find((c) => c.visibilityState === "visible" && "focus" in c) ??
        clients.find((c) => "focus" in c);
      if (client) {
        client.postMessage({ type: "notification-click", payload: notifData });
        return client.focus();
      }
      // Kaltstart: Ziel im ADRESS-FRAGMENT mitgeben. Bewusst `#` und kein `?` —
      // ein Fragment steht in keinem HTTP-Request, ein Parameter liefe als
      // Adresse zum Server und verriete ihm, mit wem der Nutzer schreibt.
      const url = notifData.target
        ? `/#${NOTIFICATION_TARGET_FRAGMENT}=${encodeURIComponent(encodeNotificationTarget(notifData.target))}`
        : "/";
      return self.clients.openWindow(url);
    })
  );
});
