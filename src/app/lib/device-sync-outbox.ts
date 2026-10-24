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
import { readLocal, writeLocalList, localKey } from "@/app/lib/local-store";

const KEY = localKey("aregoland_device_sync_outbox", {
  stays: "transport",
  why: "Outbox des Geräte-Abgleichs: hält jede Änderung, bis ein anderes eigenes Gerät quittiert.",
});
// FIFO-Deckel: Änderungen sind dedupliziert (siehe outboxKey); 200 deckt selbst
// einen großen Offline-Schwung locker ab, ohne localStorage zu sprengen.
const CAP = 200;

export interface DeviceSyncOutboxItem {
  /** Stabile Auftrags-ID = die Ack-ID auf der Wire (`ob`/`_dsack`). */
  id: string;
  /** Dedupe-Schlüssel (Typ + Entitäts-ID) — neuerer Eintrag ersetzt den älteren. */
  key: string;
  event: DeviceSyncEvent;
  /** Unix-ms, wann der Auftrag eingereiht wurde. */
  queuedAt: number;
}

/**
 * Diese Event-Typen sind FLÜCHTIG und kommen NICHT in die Outbox: Zustands-
 * Antworten/-Anfragen der Sync-Engine werden bei jedem Treffen frisch gestellt,
 * das Cloud-Backup-Manifest ist reine Live-Koordination, und eine als `vol`
 * markierte Änderung (z.B. Chat-Spiegel MIT Datei-Bytes — eine 5-MB-Base64-Datei
 * würde das localStorage-Kontingent sprengen) läuft bewusst nur live.
 */
function isTransient(event: DeviceSyncEvent): boolean {
  return (
    event.type === "sync_state" ||
    event.type === "sync_state_request" ||
    (event.type === "sync_change" && event.vol === true) ||
    // 486t: Cloud-Backup-Manifest ist reine Live-Koordination („was ist neu?") —
    // beim nächsten Abgleich-Lauf eh frisch angefragt, gehört nicht in die Outbox.
    event.type === "backup_manifest_request" ||
    event.type === "backup_manifest" ||
    // 869: Angebot + Angebots-Anfrage der Neuverbinden-Abfrage. Reine
    // Live-Auskunft über MENGEN — beim nächsten Treffen frisch gestellt, und
    // ein aufgehobenes Angebot wäre beim Zustellen längst überholt.
    event.type === "restore_offer_request" ||
    event.type === "restore_offer" ||
    // 2943: "call handled elsewhere" only matters while the sibling still rings
    // (seconds). Parked in the outbox it was replayed hours later and ended a
    // new, legitimate call from the same caller.
    event.type === "call_handled"
  );
}

/**
 * Dedupe-Schlüssel pro Event: gleiche Entität (gleicher Topf + ID) ersetzt den
 * älteren Auftrag, statt sich zu stapeln — passend zur Last-Write-Wins-Semantik
 * des Empfängers. Wert-Töpfe (eigenes Profil, Welt-Einstellungen) haben eine
 * feste ID, sodass der neueste Stand den vorigen verdrängt.
 */
function outboxKey(event: DeviceSyncEvent): string {
  if (event.type === "sync_change") return `sync_change:${event.pot}:${event.id}`;
  const a = event as Record<string, any>;
  const id = a.fileId ?? a.callerDeviceId ?? "";
  return `${event.type}:${id}`;
}

/**
 * 3660: the outbox as last parsed, with the stored text it came from. Every
 * change of the person's own data reads the outbox once and writes it once;
 * after a start that was ~200 times a minute, each parsing the whole list anew.
 * Now a read parses only when the stored text changed (a string compare) and
 * hands out a new array of the same entries — no caller changes an entry in
 * place (same pattern as `delivery-queue.ts`, 3644p).
 */
let parsed: { raw: string; items: readonly DeviceSyncOutboxItem[] } | null = null;

export function loadDeviceSyncOutbox(): DeviceSyncOutboxItem[] {
  const raw = readLocal(KEY) ?? "";
  // 3718: a store changed from outside while a write waits (account wiped, a
  // restore, another tab) wins — the waiting list of the old stand goes.
  if (waiting && raw !== waiting.base) dropWaiting();
  if (waiting) return waiting.items.slice();
  if (parsed && parsed.raw === raw) return parsed.items.slice();
  let items: DeviceSyncOutboxItem[] = [];
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list)) {
      items = list.filter(
        (i): i is DeviceSyncOutboxItem =>
          !!i && typeof i.id === "string" && typeof i.key === "string" && !!i.event,
      );
    }
  } catch { /* unreadable: empty, as before */ }
  parsed = { raw, items };
  return items.slice();
}

/**
 * 3718: the outbox is written a moment later, once for every change that came
 * meanwhile — not once per change. The page-load measuring named it on
 * elternteil2 (Android): after a start ~230 own changes and receipts a minute,
 * each writing the whole outbox anew (~110k characters, 26M a minute, the page
 * blocked a quarter of the time). While a write waits, the list in memory is
 * the outbox: every read here gets it at once. A page that ends inside the
 * wait loses the changes of those seconds from the outbox — the same window
 * the sync history has (3660), and those changes went out live already. The
 * page going away writes at once.
 */
export const OUTBOX_SAVE_DELAY_MS = 2000;
/** The list in memory, with the stored text it was derived from. */
let waiting: { base: string; items: DeviceSyncOutboxItem[] } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function dropWaiting(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  waiting = null;
}

function save(items: DeviceSyncOutboxItem[]): void {
  if (!waiting) {
    const base = readLocal(KEY);
    // An empty outbox takes its first change at once: a wait needs a stored
    // stand to compare with — an emptied store (account wiped) reads the same
    // as an outbox that was empty, and the old list must never come back.
    if (base === null) { writeLocalList(KEY, items); return; }
    waiting = { base, items };
  } else waiting.items = items;
  if (!saveTimer) {
    saveTimer = setTimeout(flushDeviceSyncOutbox, OUTBOX_SAVE_DELAY_MS);
    (saveTimer as { unref?: () => void }).unref?.();
  }
}

/**
 * Write the waiting outbox now (page going away; tests). 1445: a store that
 * refuses it keeps the refused stand readable on the shelf (`local-store.ts`)
 * for this session, and the mark stands for the display.
 */
export function flushDeviceSyncOutbox(): void {
  const w = waiting;
  dropWaiting();
  if (!w) return;
  // Changed from outside inside the wait — a newer stand, or the store emptied
  // (account wiped): that wins (see the read).
  if (readLocal(KEY) !== w.base) return;
  writeLocalList(KEY, w.items.slice(-CAP));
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
 * `null`. Dedupe pro {@link outboxKey}: ein neuer Stand derselben Entität ersetzt
 * den älteren Auftrag.
 */
export function enqueueDeviceSyncOutbox(event: DeviceSyncEvent, id: string, queuedAt: number): string | null {
  if (isTransient(event)) return null;
  const key = outboxKey(event);
  const items = loadDeviceSyncOutbox().filter((i) => i.key !== key);
  items.push({ id, key, event, queuedAt });
  // 1445: Die Ack-ID kommt auch dann zurück, wenn der Speicher die Warteschlange
  // ablehnte. `null` hieße hier „flüchtig" — dann unterbliebe der Weckruf an die
  // eigenen Geräte, und die Änderung hätte nicht einmal mehr die Live-Chance.
  // Dass sie nicht dauerhaft gepuffert ist, steht als Merker in `local-store.ts`
  // und wird dort angezeigt, statt hier die Zustellung zusätzlich zu schwächen.
  save(items.slice(-CAP));
  return id;
}

export function removeDeviceSyncOutbox(id: string): void {
  const items = loadDeviceSyncOutbox();
  const next = items.filter((i) => i.id !== id);
  if (next.length !== items.length) save(next);
}
