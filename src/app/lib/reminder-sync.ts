/**
 * Reminder-Schedule-Sync (350b) — meldet die Feuer-Zeitpunkte der lokal im
 * Service Worker (IndexedDB `aregoland_reminders`) geplanten Erinnerungen an den
 * Signaling-Server, damit dieser zur fälligen Zeit ein inhaltsfreies Wecksignal
 * (Web-Push/FCM) schickt — echter Push auch bei komplett geschlossener App.
 * Der Service Worker rendert die eigentliche Notification dann aus seinem
 * lokalen Speicher (src/sw.ts, push-Handler) — Titel/Body verlassen das Gerät nie.
 *
 * Datenschutz (350a): an den Server geht nur { id: hash(eventId), fireAt } — ein
 * undurchsichtiger SHA-256-Hash plus Zeitpunkt, kein Termin-Inhalt. An den
 * Push-Vermittler geht ohnehin nur das verschlüsselte Wecksignal.
 *
 * Voll-Satz-Sync: der Client schickt jeweils die komplette aktuelle Liste; der
 * Server ersetzt damit den gespeicherten Satz dieses Geräts (idempotent). Der
 * Aufruf passiert beim App-Start und (debounced) bei jeder Reminder-Änderung
 * über das `aregoland:reminders-changed`-Event (usePushRouting).
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { defaultPushEnabled } from '@/app/lib/notif-settings';
import { logDiag } from '@/app/lib/diagnostics';

const SIGNALING_BASE_URL =
  (import.meta as any).env?.VITE_SIGNALING_URL_HTTP ??
  `${window.location.protocol}//${window.location.host}`;

const NOTIF_KEY = 'aregoland_notifications';

// Muss zum Service Worker (src/sw.ts) passen — derselbe IndexedDB-Speicher.
const DB_NAME = 'aregoland_reminders';
const STORE_NAME = 'reminders';

// Wie weit voraus Feuer-Zeitpunkte gemeldet werden — deckt den längsten
// Reminder-Horizont (60-Tage-Serien) mit Puffer ab. Server kappt zusätzlich.
const SYNC_HORIZON_MS = 90 * 24 * 60 * 60_000;
// Knapp vergangene Reminder noch mitnehmen (Tick-Latenz/Uhr-Drift-Puffer).
const PAST_GRACE_MS = 60_000;
// Obergrenze gegen Überlauf — der Server kappt ebenfalls bei 500.
const MAX_REMINDERS = 500;

interface StoredReminder {
  eventId: string;
  title: string;
  body: string;
  fireAt: number;
}

/** Master-Push-Schalter aus den Benachrichtigungs-Einstellungen (Default an). */
function isMasterPushOn(): boolean {
  try {
    return JSON.parse(localStorage.getItem(NOTIF_KEY) ?? '{}').push ?? defaultPushEnabled();
  } catch {
    return defaultPushEnabled();
  }
}

/**
 * Liest alle gespeicherten Reminder direkt aus dem (mit dem SW geteilten)
 * IndexedDB — same-origin, kein Umweg über den SW. Best-effort: bei jedem
 * Fehler leere Liste, der Aufrufer-Pfad darf nie blockieren.
 */
function readAllReminders(): Promise<StoredReminder[]> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: StoredReminder[]) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'eventId' });
        }
      };
      req.onerror = () => done([]);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const all = tx.objectStore(STORE_NAME).getAll();
          all.onsuccess = () => done((all.result as StoredReminder[]) ?? []);
          all.onerror = () => done([]);
        } catch {
          done([]);
        }
      };
    } catch {
      done([]);
    }
  });
}

/** SHA-256(eventId) → base64url, auf 22 Zeichen gekürzt — undurchsichtige ID. */
async function hashReminderId(eventId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eventId));
  const bytes = new Uint8Array(digest);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22);
}

async function postReminders(
  deviceId: string,
  signingKey: SigningKey,
  reminders: { id: string; fireAt: number }[],
): Promise<boolean> {
  const remindersJson = JSON.stringify(reminders);
  const timestamp = new Date().toISOString();
  const signature = await signData(signingKey, deviceId + remindersJson + timestamp);
  const resp = await fetch(`${SIGNALING_BASE_URL}/push/reminders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, reminders: remindersJson, signature, timestamp }),
  });
  return resp.ok;
}

/**
 * Synchronisiert die Feuer-Zeitpunkte der lokal geplanten Erinnerungen mit dem
 * Server. Bei ausgeschaltetem Master-Push wird ein leerer Satz gesendet, damit
 * der Server alte Einträge räumt. Best-effort — Fehler werden geschluckt.
 */
export async function syncReminderSchedule(deviceId: string, signingKey: SigningKey): Promise<boolean> {
  try {
    if (typeof indexedDB === 'undefined') return false;
    if (!isMasterPushOn()) {
      logDiag("day", "reminder times → server", "count=0 push=off");
      return await postReminders(deviceId, signingKey, []);
    }
    const now = Date.now();
    const all = await readAllReminders();
    const seen = new Set<string>();
    const out: { id: string; fireAt: number }[] = [];
    for (const r of all) {
      if (typeof r.fireAt !== 'number') continue;
      if (r.fireAt < now - PAST_GRACE_MS) continue;
      if (r.fireAt > now + SYNC_HORIZON_MS) continue;
      const id = await hashReminderId(r.eventId);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, fireAt: r.fireAt });
      if (out.length >= MAX_REMINDERS) break;
    }
    logDiag("day", "reminder times → server", `count=${out.length}`);
    return await postReminders(deviceId, signingKey, out);
  } catch {
    return false;
  }
}
