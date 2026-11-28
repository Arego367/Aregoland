/** Anrufhistorie — lokaler Speicher, kein Server (siehe 33.1) */

import { clockStamp } from "@/app/lib/clock-format";
import { loadHistory, saveHistory, isPersistableRoom, type StoredMessage } from '@/app/lib/chats';
import { writeLocal, readLocal, readLocalList, localKey } from "@/app/lib/local-store";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4932c: the call log's rules are the core's (card App part `calllog`,
 * `core/src/cards/app/call_log.rs`, card 0 0.134.8): which stored entries
 * count, what is written (at most 500, no pictures, the newest 100 when the
 * store refuses), the chat line of a call and the missed calls seen. The
 * store reads and writes, the clock and the random part stay here.
 */
function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { calllog: { q, a: JSON.stringify(a) } });
}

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

export function loadCallLog(): CallLogEntry[] {
  // 2943: through the shelf (readLocalList) so a rejected write stays readable
  // this session; which entries are well-formed is the core's.
  const list = readLocalList<CallLogEntry>(CALL_LOG_KEY);
  return ask<number[]>("valid", { raw: readLocal(CALL_LOG_KEY) }).map((i) => list[i]);
}

/**
 * Schreibt das Anruf-Log quota-sicher. Lehnt der Speicher ab, kommt die vom
 * Core gekürzte Fassung einmal erneut — die Historie ist unkritisch, lieber
 * kürzen als die App crashen lassen (Forgejo #29).
 */
function persistCallLog(text: string): void {
  // 1445: Der ehrliche Schreibweg wirft nicht mehr, er MELDET — das Kürzen
  // hängt jetzt am Rückgabewert statt an einem `catch`.
  if (writeLocal(CALL_LOG_KEY, text)) return;
  if (!writeLocal(CALL_LOG_KEY, ask<string>("trim", { log: text }))) {
    // 2943: even the trimmed log was refused. The rejection is already counted
    // and shelved by local-store; say so instead of failing silently.
    console.warn('[calls] Anrufliste nicht gespeichert (Speicher voll)');
  }
}

export function saveCallLogEntry(entry: CallLogEntry): void {
  // Avatar verwerfen (neu + alt) — siehe CallLogEntry.contactAvatar.
  persistCallLog(ask<string>("add", { raw: readLocal(CALL_LOG_KEY), entry }));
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
  return JSON.parse(ask<string>("chatLine", { p, rand, stamp: clockStamp(p.timestamp) })) as StoredMessage;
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
  const text = ask<string | null>("remove", { raw: readLocal(CALL_LOG_KEY), contactId });
  if (text != null) persistCallLog(text);
}

// ── Missed-Call-Seen-Tracking (1201) ─────────────────────────────────────────
// Pro Kontakt-Id den Zeitstempel speichern, ab dem verpasste Anrufe als
// gesehen gelten. Wird beim Öffnen des Chats gesetzt, damit Missed-Call-
// Markierungen in der Menschen-Liste verschwinden.

const CALLS_SEEN_KEY = localKey("aregoland_calls_seen", {
  stays: "device",
  why: "Ab wann DIESES Gerät verpasste Anrufe eines Kontakts als gesehen führt.",
});

export function getCallsSeenAt(contactId: string): number {
  // 2943: through the shelf; which stamps count is the core's.
  return ask<number>("seenAt", { raw: readLocal(CALLS_SEEN_KEY), contactId });
}

export function markMissedCallsSeen(contactId: string): void {
  writeLocal(CALLS_SEEN_KEY, ask<string>("seenMark", { raw: readLocal(CALLS_SEEN_KEY), contactId, now: Date.now() }));
}

/** Entfernt den Seen-Timestamp eines Kontakts (Aufgabe 1299: Cleanup beim Kontakt-Entfernen). */
export function clearCallsSeenFor(contactId: string): void {
  const text = ask<string | null>("seenClear", { raw: readLocal(CALLS_SEEN_KEY), contactId });
  if (text != null) writeLocal(CALLS_SEEN_KEY, text);
}
