/** Anrufhistorie — lokaler Speicher, kein Server (siehe 33.1) */

import { loadHistory, saveHistory, isPersistableRoom, type StoredMessage } from '@/app/lib/chats';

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

// ── In-Chat-Anrufverlauf (440ae) ─────────────────────────────────────────────
// Ein beendeter Anruf erscheint zusätzlich als zentrierte Anruf-Zeile im
// Chat-Verlauf — wie eine normale Telefon-Anrufliste, nur im Chat des Profils.
// Das Anruf-Ereignis ist rein lokal (nie über P2P) und wird aus Sicht des
// jeweiligen Geräts protokolliert: ausgehend / eingehend / verpasst, mit Dauer.

/** Baut die Chat-Verlaufs-Nachricht für einen beendeten Anruf (Typ `call`). */
export function buildCallChatMessage(p: {
  callType: CallType;
  direction: CallDirection;
  durationSeconds: number | null;
  timestamp: number;
  rand?: string;
}): StoredMessage {
  const rand = p.rand ?? Math.random().toString(36).slice(2, 7);
  return {
    id: `call-${p.timestamp}-${rand}`,
    text: '',
    sender: p.direction === 'outgoing' ? 'me' : 'them',
    timestamp: new Date(p.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    status: 'sent',
    type: 'call',
    callMediaType: p.callType,
    callDirection: p.direction,
    callDurationSeconds: p.durationSeconds,
  };
}

/**
 * Hängt eine fertige Anruf-Zeile direkt an den persistierten Chat-Verlauf an.
 * NUR aus Kontexten nutzen, in denen der ChatScreen für diesen Room NICHT
 * gemountet ist (z.B. verpasster Anruf bei geschlossenem Chat) — sonst
 * überschreibt der ChatScreen-State den direkt geschriebenen Eintrag. Der
 * gemountete ChatScreen fügt den Eintrag stattdessen über seinen Message-State
 * ein (und persistiert ihn über den normalen saveHistory-Effekt).
 */
export function appendCallToHistory(roomId: string, msg: StoredMessage): void {
  if (!isPersistableRoom(roomId)) return;
  const history = loadHistory(roomId);
  history.push(msg);
  saveHistory(roomId, history);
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
