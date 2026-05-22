/** Anrufhistorie — lokaler Speicher, kein Server (siehe 33.1) */

const CALL_LOG_KEY = 'aregoland_call_log';

export type CallDirection = 'incoming' | 'outgoing' | 'missed';
export type CallType = 'audio' | 'video';

export interface CallLogEntry {
  id: string;
  contactId: string;
  contactName: string;
  contactAvatar: string;
  callType: CallType;
  direction: CallDirection;
  timestamp: number;
  durationSeconds: number | null;
}

export function loadCallLog(): CallLogEntry[] {
  try {
    return JSON.parse(localStorage.getItem(CALL_LOG_KEY) ?? '[]');
  } catch {
    return [];
  }
}

export function saveCallLogEntry(entry: CallLogEntry): void {
  const log = loadCallLog();
  log.unshift(entry);
  if (log.length > 500) log.splice(500);
  localStorage.setItem(CALL_LOG_KEY, JSON.stringify(log));
}

export function clearCallLog(): void {
  localStorage.removeItem(CALL_LOG_KEY);
}

/** Entfernt alle Anruf-Einträge eines Kontakts (Aufgabe 1299: Cleanup beim Kontakt-Entfernen). */
export function removeCallLogEntriesFor(contactId: string): void {
  const log = loadCallLog();
  const filtered = log.filter((e) => e.contactId !== contactId);
  if (filtered.length === log.length) return;
  localStorage.setItem(CALL_LOG_KEY, JSON.stringify(filtered));
}

// ── Missed-Call-Seen-Tracking (1201) ─────────────────────────────────────────
// Pro Kontakt-Id den Zeitstempel speichern, ab dem verpasste Anrufe als
// gesehen gelten. Wird beim Öffnen des Chats gesetzt, damit Missed-Call-
// Markierungen in der Menschen-Liste verschwinden.

const CALLS_SEEN_KEY = 'aregoland_calls_seen';

function loadCallsSeen(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(CALLS_SEEN_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function getCallsSeenAt(contactId: string): number {
  return loadCallsSeen()[contactId] ?? 0;
}

export function markMissedCallsSeen(contactId: string): void {
  const all = loadCallsSeen();
  all[contactId] = Date.now();
  localStorage.setItem(CALLS_SEEN_KEY, JSON.stringify(all));
}

export function clearAllCallsSeen(): void {
  localStorage.removeItem(CALLS_SEEN_KEY);
}

/** Entfernt den Seen-Timestamp eines Kontakts (Aufgabe 1299: Cleanup beim Kontakt-Entfernen). */
export function clearCallsSeenFor(contactId: string): void {
  const all = loadCallsSeen();
  if (!(contactId in all)) return;
  delete all[contactId];
  localStorage.setItem(CALLS_SEEN_KEY, JSON.stringify(all));
}
