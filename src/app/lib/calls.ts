/** Anrufhistorie — lokaler Speicher, kein Server (siehe 33.1) */

import { clockStamp } from "@/app/lib/clock-format";
import { loadHistory, saveHistory, isPersistableRoom, type StoredMessage } from '@/app/lib/chats';
import { writeLocal, readLocal, readLocalList, localKey } from "@/app/lib/local-store";

const CALL_LOG_KEY = localKey("aregoland_call_log", {
  stays: "unserved",
  why: "Die Anrufliste gehört dem Menschen; ausgehende Anrufe stehen nur auf dem anrufenden Gerät, kein Topf trägt sie.",
});

export type CallDirection = 'incoming' | 'outgoing' | 'missed';
export type CallType = 'audio' | 'video';

export interface CallLogEntry {
  id: string;
  contactId: string;
  contactName: string;
  /**
   * Wird NICHT mehr persistiert (Forgejo #29): ein Base64-Avatar pro Eintrag
   * sprengte bei bis zu 500 Einträgen die localStorage-Quota. Name/Bild löst der
   * Listen-Aufbau (menschen.ts) aus Kontakt/Chat/geteiltem Profil auf. Feld bleibt
   * optional, damit alte (noch nicht migrierte) Einträge weiter rendern.
   */
  contactAvatar?: string;
  callType: CallType;
  direction: CallDirection;
  timestamp: number;
  durationSeconds: number | null;
}

/** 2943 — only well-formed entries; a corrupt/foreign value must not crash the list. */
function isCallLogEntry(e: unknown): e is CallLogEntry {
  if (!e || typeof e !== 'object') return false;
  const x = e as Record<string, unknown>;
  return typeof x.id === 'string'
    && typeof x.contactId === 'string'
    && typeof x.timestamp === 'number'
    && (x.callType === 'audio' || x.callType === 'video')
    && (x.direction === 'incoming' || x.direction === 'outgoing' || x.direction === 'missed');
}

export function loadCallLog(): CallLogEntry[] {
  // 2943: through the shelf (readLocalList) so a rejected write stays readable
  // this session, and validated so a non-array/garbage value yields [].
  return readLocalList<unknown>(CALL_LOG_KEY).filter(isCallLogEntry);
}

/** Entfernt das schwere Avatar-Feld — neuer Eintrag wie auch migrierte Altlast. */
function stripAvatar({ contactAvatar: _drop, ...rest }: CallLogEntry): CallLogEntry {
  return rest;
}

/**
 * Schreibt das Anruf-Log quota-sicher. Bei QuotaExceededError werden die ältesten
 * Einträge abgeworfen und einmal erneut versucht — die Historie ist unkritisch,
 * lieber kürzen als die App crashen lassen (Forgejo #29).
 */
function persistCallLog(log: CallLogEntry[]): void {
  // 1445: Der ehrliche Schreibweg wirft nicht mehr, er MELDET — das Kürzen
  // hängt jetzt am Rückgabewert statt an einem `catch`.
  if (writeLocal(CALL_LOG_KEY, JSON.stringify(log))) return;
  if (!writeLocal(CALL_LOG_KEY, JSON.stringify(log.slice(0, 100)))) {
    // 2943: even the trimmed log was refused. The rejection is already counted
    // and shelved by local-store; say so instead of failing silently.
    console.warn('[calls] Anrufliste nicht gespeichert (Speicher voll)');
  }
}

export function saveCallLogEntry(entry: CallLogEntry): void {
  // Avatar verwerfen (neu + alt) — siehe CallLogEntry.contactAvatar.
  const log = loadCallLog().map(stripAvatar);
  log.unshift(stripAvatar(entry));
  if (log.length > 500) log.splice(500);
  persistCallLog(log);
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
    timestamp: clockStamp(p.timestamp),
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
 * gemountete ChatScreen legt den Eintrag stattdessen über `appendOwnMessage`
 * ab — das schreibt Zustand UND Speicher, und zwar sofort statt erst im
 * Persist-Effekt (896).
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
  persistCallLog(filtered.map(stripAvatar));
}

// ── Missed-Call-Seen-Tracking (1201) ─────────────────────────────────────────
// Pro Kontakt-Id den Zeitstempel speichern, ab dem verpasste Anrufe als
// gesehen gelten. Wird beim Öffnen des Chats gesetzt, damit Missed-Call-
// Markierungen in der Menschen-Liste verschwinden.

const CALLS_SEEN_KEY = localKey("aregoland_calls_seen", {
  stays: "device",
  why: "Ab wann DIESES Gerät verpasste Anrufe eines Kontakts als gesehen führt.",
});

function loadCallsSeen(): Record<string, number> {
  // 2943: through the shelf, and only plain objects with numeric stamps.
  try {
    const parsed: unknown = JSON.parse(readLocal(CALLS_SEEN_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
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
  writeLocal(CALLS_SEEN_KEY, JSON.stringify(all));
}

/** Entfernt den Seen-Timestamp eines Kontakts (Aufgabe 1299: Cleanup beim Kontakt-Entfernen). */
export function clearCallsSeenFor(contactId: string): void {
  const all = loadCallsSeen();
  if (!(contactId in all)) return;
  delete all[contactId];
  writeLocal(CALLS_SEEN_KEY, JSON.stringify(all));
}
