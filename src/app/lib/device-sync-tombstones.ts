/**
 * Device-Sync — Lösch-Notizen (Tombstones) für reinen P2P-Abgleich (Aufgabe 370).
 *
 * Hintergrund: Seit der Server-Inbox-Puffer (`pending_device_sync`) raus ist,
 * lernt ein wieder-erreichbares Gerät gelöschte Einträge AUSSCHLIESSLICH über den
 * Schnappschuss-Austausch beim direkten Treffen. Ein reiner Zustands-Schnappschuss
 * ist aber additiv (Last-Write-Wins-Merge fügt nur hinzu) — er kann eine Löschung
 * nicht ausdrücken. Folge war der 257b-Bug: gelöschte Einträge tauchten nach
 * Reconnect wieder auf, weil das Gegen-Gerät seinen alten Stand zurückspielte.
 *
 * Lösung: pro gelöschtem Eintrag eine Lösch-Notiz `{ pot, id → deletedAt }`. Die
 * Notiz reist im Schnappschuss mit und wirkt als „Quittung": ein Eintrag, dessen
 * Zeitstempel NICHT jünger ist als seine Lösch-Notiz, bleibt gelöscht und wird
 * beim Merge weder angenommen noch lokal wiederbelebt.
 *
 * Speicher: ein einziger localStorage-Topf, nach „Pot" (Datentopf, z.B.
 * `cal_event`) und ID gegliedert. Notizen verfallen nach {@link RETENTION_MS} —
 * großzügig bemessen, damit jedes real genutzte Gerät bis dahin einmal abgeglichen
 * hat. Ein dauerhaft verlorenes Gerät entfernt der Nutzer manuell im Geräte-Screen
 * (bewusster Trade-off, siehe Aufgabe 370).
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3996b: the notes, their sweep (180 days; delivery notes 14 days and 1,500),
// the merge with its future clamp and the parse cache (3644) live in the
// core's account card (part `sync`, start module, over the sync engine's own
// `transport/sync/tombstones.rs`); this file is the adapter.

const TOMBSTONES_KEY = localKey("aregoland_sync_tombstones", {
  stays: "transport",
  why: "Lösch-Notizen des Verteilers; sie reisen im Schnappschuss mit, dieser Speicher ist die Buchhaltung dieses Geräts.",
});
// Read and written by the core; the door is answered here.
void TOMBSTONES_KEY;

/** Per pot: `id → deletedAt` (epoch ms). */
export type TombstoneSet = Record<string, number>;
/** All notes: `pot → TombstoneSet`. */
export type TombstoneBundle = Record<string, TombstoneSet>;

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

function act<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { sync: action });
}

/**
 * 4182: the notes are written a moment later, once for every change that came
 * meanwhile — not once per change. The page-load measuring named it on the
 * kind2 PC (Linux): 276 writes of the whole store (~230k characters, sealed by
 * the vault each time) in one minute, one per removal of a sibling's answer,
 * and the page stood still for 9.2 s. While a write waits, the notes in the
 * core are the notes: every check gets them at once. A page that ends inside
 * the wait loses the notes of those seconds — the outbox's window (3718); the
 * page going away writes at once. Switched on by the app's start
 * ({@link holdTombstoneWrites}); a smoke or a vector without it writes at once.
 */
export const TOMBSTONES_SAVE_DELAY_MS = 2000;
let holding = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** A change may wait: the timer writes it. */
function changed(): void {
  if (!holding || saveTimer) return;
  saveTimer = setTimeout(flushTombstones, TOMBSTONES_SAVE_DELAY_MS);
  (saveTimer as { unref?: () => void }).unref?.();
}

/**
 * 4928s: the core changed the notes itself (an incoming entry cleared its
 * note, an incoming removal marked one, `transport/sync/incoming.rs`) — the
 * write waits like any other change here.
 */
export function tombstonesChangedByCore(): void {
  changed();
}

/** Write a waiting change now (the timer, the page going away, tests). */
export function flushTombstones(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  act({ op: "notesFlush" });
}

/** The app's start: from here on a changed note is written by the timer. */
export function holdTombstoneWrites(): void {
  if (holding) return;
  holding = true;
  act({ op: "notesLater" });
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", flushTombstones);
    window.addEventListener("visibilitychange", () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") flushTombstones();
    });
  }
}

// A pot or an id is a member name: JavaScript turned any value into its text
// (`set[undefined]` reads "undefined"); the core takes texts only.
const key = (v: unknown): string => String(v);

/**
 * Note a deletion (a synced entry was deleted here). A younger note stays;
 * nothing new and nothing swept writes nothing (3644).
 */
export function markTombstone(pot: string, id: string, deletedAtMs: number = Date.now()): void {
  // NaN and ±Infinity have no JSON form; the core refuses them too.
  if (!id || !Number.isFinite(deletedAtMs)) return;
  act({ op: "mark", pot: key(pot), id: key(id), at: deletedAtMs });
  changed();
}

/**
 * 4030: {@link markTombstone} for many ids of one pot at once — one write of
 * the store for all of them. Every note rewrote the whole store (~190 k
 * characters on the freund PC), and a burst of receipts that cleared a few
 * hundred delivery orders wrote it 368 times in one minute (69.5 M).
 */
export function markTombstones(pot: string, ids: readonly string[], deletedAtMs: number = Date.now()): void {
  // NaN and ±Infinity have no JSON form; the core refuses them too.
  if (!Number.isFinite(deletedAtMs)) return;
  act({ op: "markMany", pot: key(pot), ids: ids.filter((id) => !!id).map(key), at: deletedAtMs });
  changed();
}

/** When the entry was deleted (0 = no note). */
export function tombstonedAt(pot: string, id: string): number {
  return ask<number>({ q: "tombstonedAt", pot: key(pot), id: key(id) });
}

/**
 * Is this record overtaken by a deletion note? `true` means drop it, do not
 * bring it back (the note is at least as young as the record).
 */
export function isResurrection(pot: string, id: string, recordTsMs: number): boolean {
  // NaN and ±Infinity have no JSON form: `at >= ts` as before, here.
  if (!Number.isFinite(recordTsMs)) {
    const at = tombstonedAt(pot, id);
    return at > 0 && at >= recordTsMs;
  }
  return ask<boolean>({ q: "resurrection", pot: key(pot), id: key(id), ts: recordTsMs });
}

/**
 * Drop a note — an entry is made anew on purpose (same id, new content after
 * the deletion); then it may live again.
 */
export function clearTombstone(pot: string, id: string): void {
  act({ op: "clear", pot: key(pot), id: key(id) });
  changed();
}

/** The notes of the named pots for the snapshot (empty pots left out). */
export function exportTombstones(pots: string[]): TombstoneBundle {
  return JSON.parse(ask<string>({ q: "export", pots: pots.map(key) })) as TombstoneBundle;
}

/**
 * Take a sibling's notes (the younger one wins; a time in the future is clamped
 * to now, 710e). `allowedPots` limits them to the receiving area's pots (944a).
 * Returns, per pot, the notes that are new or raised — the caller deletes
 * exactly those here.
 */
export function mergeTombstones(
  incoming: TombstoneBundle | undefined,
  allowedPots?: readonly string[],
): TombstoneBundle {
  if (!incoming || typeof incoming !== "object") return {};
  const effective = JSON.parse(act<string>({ op: "merge", incoming: JSON.stringify(incoming), allowed: allowedPots ? [...allowedPots] : null })) as TombstoneBundle;
  changed();
  return effective;
}
