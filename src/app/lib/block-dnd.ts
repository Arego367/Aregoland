/**
 * Block-DND — wertet den Nicht-Stoeren-Modus des aktuell laufenden TimeBlocks aus.
 *
 * TimeBlocks sind im Kalender pro Wochentag + Zeitraum konfiguriert
 * (`aregoland_calendar_time_blocks`). Pro Block kann ein DND-Modus
 * (Stumm / Vibration / Normal) hinterlegt sein, plus Whitelist-Eintraege
 * (Einzel-Kontakte oder Listen aus den Tabs).
 *
 * Listen-Eintraege haben das Format `list:<tabId>` und werden ueber
 * `aregoland_contact_categories` aufgeloest (jeder Kontakt hat eine Liste an
 * Kategorie-Tab-IDs zu denen er gehoert).
 *
 * 4025: the rules run in the core (card 5 part 8, part `blocks`,
 * `core/src/cards/day/blocks.rs`): the stored blocks in rank order, the
 * running block's do-not-disturb and the whitelist. The local clock is read
 * here and handed in. The block at a minute and the valid window are asked
 * inside the views' render loops, so they keep a web twin here, held equal to
 * the core by the vectors (`day-blocks.json`). Before the cards module stands
 * (an incoming message right after the start) there is no block
 * do-not-disturb — the per-chat mute and the quiet hours still apply.
 */
import type {
  TimeBlock,
  DndNotificationMode,
} from "@/app/types";
import { isChatMuted } from "@/app/lib/chat-mute";
import { isQuietHoursActive } from "@/app/lib/quiet-hours";
import { cardsReady } from "@/app/lib/core/app-core";
import { askDay } from "@/app/lib/day-core";

export interface ActiveBlockDND {
  blockId: string;
  blockName: string;
  mode: DndNotificationMode;
  whitelist: string[];
}

/**
 * Roh gespeicherte Zeitblöcke — für Konsumenten außerhalb des CalendarScreen
 * (z.B. Aufgaben-Editor/DayView für die Zeitblock-Zuordnung `Task.timeBlockId`).
 * Ohne die Legacy-Migration des CalendarScreen; für Name/Farbe/Typ-Anzeige und
 * ID-Lookup reicht der Roh-Stand. Sortiert nach `priority` (Editor-Reihenfolge).
 * Gelesen über `readLocal` — ein bei vollem Speicher zurückgehaltener Stand gilt.
 */
export function loadTimeBlocksRaw(): TimeBlock[] {
  return askDay("blocks", "raw", {});
}

function timeToMinutes(t: string): number {
  if (!t) return 0;
  const [h, m] = t.split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Ist das Zeitfenster eines Blocks gültig? Blöcke laufen nicht über
 * Mitternacht: das Ende muss NACH dem Beginn liegen. Der Zeitblock-Editor
 * speichert nur gültige Fenster; ein Altbestand mit Ende <= Beginn ist nirgends
 * aktiv (Raster, Nicht-stören, Slot-Auswahl).
 */
export function isBlockWindowValid(startTime: string, endTime: string): boolean {
  return timeToMinutes(endTime) > timeToMinutes(startTime);
}

/**
 * Die EINE Vorrang-Regel bei überlappenden Blöcken — für das Tagesraster und
 * für Nicht-stören gleich: von den Blöcken, die `minute` abdecken, gewinnt der
 * ERSTE in Rangfolge (niedrigste `priority` = oben im Editor). `blocks` muss
 * schon in Rangfolge stehen und auf den Tag aufgelöst sein (`blocksOnDate`).
 */
export function blockAtMinute<T extends Pick<TimeBlock, "startTime" | "endTime">>(
  blocks: readonly T[],
  minute: number,
): T | undefined {
  for (const block of blocks) {
    if (timeToMinutes(block.startTime) <= minute && minute < timeToMinutes(block.endTime)) return block;
  }
  return undefined;
}

/** Local YYYY-MM-DD (matches the format exceptions are stored in). */
function localDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Liefert den DND-Eintrag des aktuell laufenden Zeitblocks.
 * - Beruecksichtigt Wochentage, Zeitfenster und Ausnahmen (inkl. Ersatz-Block
 *   mit SEINEN Nicht-stoeren-Regeln, 5.10.3).
 * - Bei mehreren ueberlappenden Bloecken gewinnt der mit der niedrigsten
 *   `priority` — dieselbe Regel wie im Tagesraster (`blockAtMinute`).
 * - `null` wenn kein Block aktiv ist, DND auf dem aktiven Block aus, oder das
 *   Karten-Modul noch nicht steht.
 */
export function getActiveBlockDND(now: Date = new Date()): ActiveBlockDND | null {
  if (!cardsReady()) return null;
  // JS Date.getDay(): 0=Sonntag..6=Samstag; TimeBlock.daysOfWeek: 0=Montag..6=Sonntag.
  const jsDay = now.getDay();
  return askDay("blocks", "active", {
    date: localDateStr(now),
    weekday: jsDay === 0 ? 6 : jsDay - 1,
    minutes: now.getHours() * 60 + now.getMinutes(),
  });
}

/** Steht dieser Kontakt direkt oder ueber eine Liste (`list:<tab>`) auf der Whitelist? */
export function isInBlockWhitelist(
  deviceId: string | null | undefined,
  whitelist: string[],
): boolean {
  return askDay("blocks", "whitelisted", { deviceId, whitelist });
}

/**
 * Komfort-API fuer Call/Messenger-Pfade.
 * Liefert den DND-Modus, der fuer eine eingehende Nachricht/Anruf von
 * `deviceId` greift — oder `null` wenn das Verhalten unveraendert bleiben
 * soll (kein aktiver Block, DND aus, oder Sender auf Whitelist).
 */
export function getActiveBlockDndForSender(
  deviceId: string | null | undefined,
  now: Date = new Date(),
): DndNotificationMode | null {
  const active = getActiveBlockDND(now);
  if (!active) return null;
  if (isInBlockWhitelist(deviceId, active.whitelist)) return null;
  return active.mode;
}

/**
 * Effektiver Ruhe-Modus für eine eingehende Nachricht/einen Anruf von
 * `deviceId` — kombiniert alle drei Quellen (Aufgabe 446f), stärkste gewinnt:
 *  1. Pro-Chat stummgeschaltet → `'silent'` (kein Ton/Banner für diesen Chat).
 *  2. Ruhezeit aktiv (eigen oder vom Verwalter, Kinderschutz) → `'silent'`.
 *  3. sonst der Kalender-Block-DND-Modus (Stumm/Vibration/Normal) wie bisher.
 *
 * `'silent'` unterdrückt in den Aufrufern Ton, Vibration und die System-
 * Benachrichtigung; ein Anruf zeigt weiterhin sein Banner, aber lautlos.
 */
export function getEffectiveDndForSender(
  deviceId: string | null | undefined,
  now: Date = new Date(),
): DndNotificationMode | null {
  if (isChatMuted(deviceId)) return "silent";
  if (isQuietHoursActive(now)) return "silent";
  return getActiveBlockDndForSender(deviceId, now);
}
