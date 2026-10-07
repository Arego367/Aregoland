/**
 * Bearbeiten-Outbox pro Peer-Room.
 *
 * Muster wie `booking-pending.ts`/`absence-pending.ts`: Der neue Text einer
 * bearbeiteten Nachricht ist ein Einweg-Ruf über den DataChannel (`msg_edit`).
 * Geht er gerade nicht raus — Gegenseite offline ODER Leitung noch ungeprüft
 * (fail-closed) — wartet er hier lokal auf dem Gerät und geht beim nächsten
 * gemeinsamen Online-Fenster nach (Flush beim `connected`-Status, siehe
 * `flushPendingEdit` in use-p2p-handlers.ts). Ohne diesen Weg wäre die Korrektur
 * ersatzlos weg und die Gegenseite behielte für immer den alten Text.
 *
 * Rein lokal: kein Server-Puffer, auch kein verschlüsselter (eiserne Regel). Die
 * Korrektur liegt allein auf dem eigenen Gerät, bis eine direkte Leitung steht —
 * egal wie lange das dauert, darum auch kein Verfalls-Datum.
 *
 * Je Nachricht zählt nur der NEUESTE Text: mehrfaches Bearbeiten derselben
 * Nachricht ersetzt den Eintrag (Schlüssel = `msgId`), es stapeln sich keine
 * Zwischenstände.
 */

import { writeLocal, readLocal, dropLocal, localKeyFamily } from "@/app/lib/local-store";
const PENDING_PREFIX = 'aregoland_edit_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Bearbeitungen, bis die Gegenseite erreichbar ist.",
});

export interface PendingEditItem {
  /** Nachricht, deren Text ersetzt wird — zugleich Dedupe-/Entfern-Schlüssel. */
  msgId: string;
  /** Der zuletzt bearbeitete Text (nicht der Zwischenstand). */
  text: string;
}

export function loadEditPending(roomId: string): PendingEditItem[] {
  try {
    // 2943 (I MED 1): through the shelf — a correction written while the quota
    // was full sits there, and a raw read never saw it (never flushed).
    const parsed = JSON.parse(readLocal(pendingKey(roomId)) ?? '[]');
    return Array.isArray(parsed) ? (parsed as PendingEditItem[]) : [];
  } catch {
    return [];
  }
}

/** Merkt den neuen Text vor. Ein älterer Stand derselben Nachricht fällt raus. */
export function addEditPending(roomId: string, msgId: string, text: string): void {
  const queue = loadEditPending(roomId).filter((q) => q.msgId !== msgId);
  queue.push({ msgId, text });
  writeLocal(pendingKey(roomId), JSON.stringify(queue));
}

export function removeEditPending(roomId: string, msgId: string): void {
  const remaining = loadEditPending(roomId).filter((q) => q.msgId !== msgId);
  if (remaining.length === 0) dropLocal(pendingKey(roomId));
  else writeLocal(pendingKey(roomId), JSON.stringify(remaining));
}

/** Löscht die ganze Bearbeiten-Outbox eines Rooms (Chatverlauf gelöscht). */
export function clearEditPending(roomId: string): void {
  dropLocal(pendingKey(roomId));
}
