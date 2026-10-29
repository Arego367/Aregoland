/**
 * Persistente Sender-Outbox für den Geräte-Abgleich (Aufgabe 483g).
 *
 * Problem (Audit 483e, Ursache A + Befund 4): Der device-sync-Kanal wirft eine
 * Änderung EINMAL in den P2P-Raum und sie ist weg, wenn gerade kein anderes
 * eigenes Gerät online ist; die bisherige Outbox lebte nur im Arbeitsspeicher und
 * ging beim App-Schließen verloren. Eiserne Regel: der Server puffert NICHTS —
 * also muss der SENDER lokal puffern, bis ein anderes Gerät den Empfang bestätigt.
 *
 * Lösung — gleiches Muster wie `contact-outbox.ts` (374) und `absence-pending.ts`
 * (379d): jede zu verteilende Änderung (alles außer den flüchtigen Snapshot-/
 * Anfrage-Events) landet hier in `localStorage` und überlebt das App-Schließen.
 * Sie bleibt liegen, bis ein anderes Gerät sie per Empfangs-Bestätigung quittiert
 * (siehe device-sync.ts, `_dsack`) — dann löscht der Sender sie. Beim WS-Join und
 * beim App-Start werden alle offenen Einträge erneut gesendet. Folge wie gewollt:
 * die Änderung kommt an, sobald beide Geräte mal erreichbar sind — egal ob Minuten
 * oder Wochen später.
 *
 * Rein lokal pro Gerät; `localStorage.clear()` beim Konto-Reset räumt mit.
 */

import type { DeviceSyncEvent } from "@/app/lib/device-sync";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard } from "@/app/lib/core/app-core";

// 3996d: the list, its transient events, dedupe key and 200 cap, the parse
// cache (3660) and the write-behind (3718) live in the core's account card
// (part `sync`, start module, over the sync engine's `transport/sync/outbox.rs`).
// Here stay the two-second timer and the page going away.

const KEY = localKey("aregoland_device_sync_outbox", {
  stays: "transport",
  why: "Outbox des Geräte-Abgleichs: hält jede Änderung, bis ein anderes eigenes Gerät quittiert.",
});
// Read and written by the core; the door is answered here.
void KEY;

export interface DeviceSyncOutboxItem {
  /** Stabile Auftrags-ID = die Ack-ID auf der Wire (`ob`/`_dsack`). */
  id: string;
  /** Dedupe-Schlüssel (Typ + Entitäts-ID) — neuerer Eintrag ersetzt den älteren. */
  key: string;
  event: DeviceSyncEvent;
  /** Unix-ms, wann der Auftrag eingereiht wurde. */
  queuedAt: number;
}

function act<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { sync: action });
}

/** The core dropped its waiting list (a store changed from outside wins): so does the timer. */
function afterCore(answer: { wait?: boolean; dropped?: boolean }): void {
  if (answer.dropped && saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (answer.wait && !saveTimer) {
    saveTimer = setTimeout(flushDeviceSyncOutbox, OUTBOX_SAVE_DELAY_MS);
    (saveTimer as { unref?: () => void }).unref?.();
  }
}

/**
 * 3660: the outbox as last read, with the core's generation of it. A read the
 * core answers with `same` hands out a new array of the same entries — no
 * parse (no caller changes an entry in place); only a changed list crosses the
 * border again (one parse of the answer, one of the list).
 */
let parsed: { gen: number; items: readonly DeviceSyncOutboxItem[] } | null = null;

export function loadDeviceSyncOutbox(): DeviceSyncOutboxItem[] {
  const answer = act<{ items?: string; same?: boolean; gen: number; dropped: boolean }>({ op: "outboxLoad", have: parsed?.gen });
  afterCore(answer);
  if (answer.same && parsed) return parsed.items.slice();
  const items = JSON.parse(answer.items ?? "[]") as DeviceSyncOutboxItem[];
  parsed = { gen: answer.gen, items };
  return items.slice();
}

/**
 * 3718: the outbox is written a moment later, once for every change that came
 * meanwhile — not once per change. The page-load measuring named it on
 * elternteil2 (Android): after a start ~230 own changes and receipts a minute,
 * each writing the whole outbox anew (~110k characters, 26M a minute, the page
 * blocked a quarter of the time). While a write waits, the list in memory is
 * the outbox: every read gets it at once. A page that ends inside the
 * wait loses the changes of those seconds from the outbox — the same window
 * the sync history has (3660), and those changes went out live already. The
 * page going away writes at once.
 */
export const OUTBOX_SAVE_DELAY_MS = 2000;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Write the waiting outbox now (page going away; tests). 1445: a store that
 * refuses it keeps the refused stand readable on the shelf (`local-store.ts`)
 * for this session, and the mark stands for the display.
 */
export function flushDeviceSyncOutbox(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  act({ op: "outboxFlush" });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushDeviceSyncOutbox);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushDeviceSyncOutbox();
  });
}

/**
 * Reiht ein Event ein und gibt die stabile Auftrags-ID zurück (= Ack-ID auf der
 * Wire). Flüchtige Events (Snapshots/Anfragen) werden NICHT gepuffert → Rückgabe
 * `null`. Dedupe pro Entität: ein neuer Stand derselben Entität ersetzt den
 * älteren Auftrag. 1445: die ID kommt auch zurück, wenn der Speicher die
 * Warteschlange ablehnte (der Merker steht in `local-store.ts`).
 */
export function enqueueDeviceSyncOutbox(event: DeviceSyncEvent, id: string, queuedAt: number): string | null {
  const answer = act<{ id: string | null; wait: boolean; dropped: boolean }>({ op: "outboxEnqueue", event: JSON.stringify(event), id, at: queuedAt });
  afterCore(answer);
  return answer.id;
}

export function removeDeviceSyncOutbox(id: string): void {
  afterCore(act<{ wait: boolean; dropped: boolean }>({ op: "outboxRemove", id }));
}
