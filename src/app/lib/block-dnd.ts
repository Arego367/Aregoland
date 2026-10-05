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
 */
import type {
  TimeBlock,
  DndNotificationMode,
} from "@/app/types";
import { isChatMuted } from "@/app/lib/chat-mute";
import { isQuietHoursActive } from "@/app/lib/quiet-hours";
import { blocksOnDate } from "@/app/lib/block-substitute";
import { readLocal } from "@/app/lib/local-store";

// Verfügbarkeits-Semantik lebt jetzt beim Block-Typ-Katalog; hier nur re-exportiert,
// damit bestehende Importe (SlotPickerModal) unverändert weiter funktionieren.
export { blockTypeAvailability } from "@/app/lib/block-types";

const TIME_BLOCKS_KEY = "aregoland_calendar_time_blocks";
const CONTACT_CATEGORIES_KEY = "aregoland_contact_categories";
const LIST_PREFIX = "list:";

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
  try {
    const raw = JSON.parse(readLocal(TIME_BLOCKS_KEY) ?? "[]");
    return Array.isArray(raw)
      ? (raw as TimeBlock[]).slice().sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      : [];
  } catch {
    return [];
  }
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
 * - Beruecksichtigt Wochentage, Zeitfenster und Ausnahmen (inkl. Ersatz-Block).
 * - Bei mehreren ueberlappenden Bloecken gewinnt der mit der niedrigsten
 *   `priority` (per Konvention: niedriger = hoeher priorisiert) — dieselbe
 *   Regel wie im Tagesraster (`blockAtMinute`).
 * - `null` wenn kein Block aktiv ist oder DND auf dem aktiven Block aus.
 */
export function getActiveBlockDND(now: Date = new Date()): ActiveBlockDND | null {
  const blocks = loadTimeBlocksRaw();
  if (blocks.length === 0) return null;

  // JS Date.getDay(): 0=Sonntag..6=Samstag.
  // TimeBlock.daysOfWeek: 0=Montag..6=Sonntag.
  const jsDay = now.getDay();
  const tbDay = jsDay === 0 ? 6 : jsDay - 1;

  const minutes = now.getHours() * 60 + now.getMinutes();
  const dateStr = localDateStr(now);

  // `loadTimeBlocksRaw` liefert schon in Rangfolge; `blocksOnDate` filtert den
  // Wochentag und setzt an Ausnahme-Tagen den Ersatz-Block mit SEINEN
  // Nicht-stoeren-Regeln ins Fenster (5.10.3) — ohne Ersatz faellt der Block aus.
  // Bloecke mit Ende <= Beginn sind nie aktiv (kein Lauf ueber Mitternacht).
  const effective = blockAtMinute(blocksOnDate(blocks, dateStr, tbDay), minutes);
  if (!effective) return null;

  const dnd = effective.doNotDisturb;
  if (!dnd?.enabled) return null;

  return {
    blockId: effective.id,
    blockName: effective.name,
    mode: dnd.notificationMode,
    whitelist: dnd.allowedContacts ?? [],
  };
}

/** Kontakte einer Liste (Tab) auflösen. */
function membersOfList(tabId: string): Set<string> {
  try {
    const raw = JSON.parse(
      localStorage.getItem(CONTACT_CATEGORIES_KEY) ?? "{}",
    );
    const out = new Set<string>();
    if (raw && typeof raw === "object") {
      for (const [deviceId, cats] of Object.entries(raw)) {
        if (Array.isArray(cats) && (cats as unknown[]).includes(tabId)) {
          out.add(deviceId);
        }
      }
    }
    return out;
  } catch {
    return new Set();
  }
}

/** Steht dieser Kontakt direkt oder ueber eine Liste auf der Whitelist? */
export function isInBlockWhitelist(
  deviceId: string | null | undefined,
  whitelist: string[],
): boolean {
  if (!deviceId) return false;
  for (const entry of whitelist) {
    if (entry === deviceId) return true;
    if (entry.startsWith(LIST_PREFIX)) {
      const tabId = entry.slice(LIST_PREFIX.length);
      if (membersOfList(tabId).has(deviceId)) return true;
    }
  }
  return false;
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
