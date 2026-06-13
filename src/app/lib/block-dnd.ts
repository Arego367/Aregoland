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
  TimeBlockException,
  DndNotificationMode,
  BlockType,
} from "@/app/types";
import { isChatMuted } from "@/app/lib/chat-mute";
import { isQuietHoursActive } from "@/app/lib/quiet-hours";

const TIME_BLOCKS_KEY = "aregoland_calendar_time_blocks";
const CONTACT_CATEGORIES_KEY = "aregoland_contact_categories";
const LIST_PREFIX = "list:";

export interface ActiveBlockDND {
  blockId: string;
  blockName: string;
  mode: DndNotificationMode;
  whitelist: string[];
}

function loadTimeBlocksRaw(): TimeBlock[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TIME_BLOCKS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function timeToMinutes(t: string): number {
  if (!t) return 0;
  const [h, m] = t.split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function isPausedByException(
  exceptions: TimeBlockException[] | undefined,
  dateStr: string,
): boolean {
  if (!exceptions || exceptions.length === 0) return false;
  return exceptions.some((ex) => dateStr >= ex.startDate && dateStr <= ex.endDate);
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
 * - Beruecksichtigt Wochentage, Zeitfenster und Ausnahmen.
 * - Bei mehreren ueberlappenden Bloecken gewinnt der mit der niedrigsten
 *   `priority` (per Konvention: niedriger = hoeher priorisiert).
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

  // niedrigste priority zuerst
  const sorted = [...blocks].sort(
    (a, b) => (a.priority ?? 0) - (b.priority ?? 0),
  );

  for (const block of sorted) {
    const days =
      block.daysOfWeek ??
      (block.dayOfWeek !== undefined ? [block.dayOfWeek] : []);
    if (!days.includes(tbDay)) continue;

    const start = timeToMinutes(block.startTime);
    const end = timeToMinutes(block.endTime);
    // Bloecke ueber Mitternacht werden aktuell nicht unterstuetzt.
    // Der Editor erzwingt start < end (noch) nicht, daher koennen Bloecke mit
    // end <= start gespeichert werden; sie werden hier uebersprungen und nie aktiv.
    if (minutes < start || minutes >= end) continue;

    if (isPausedByException(block.exceptions, dateStr)) continue;

    const dnd = block.doNotDisturb;
    if (!dnd?.enabled) return null;

    return {
      blockId: block.id,
      blockName: block.name,
      mode: dnd.notificationMode,
      whitelist: dnd.allowedContacts ?? [],
    };
  }

  return null;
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
 * Verfügbarkeits-Semantik eines Block-Typs in einem gegebenen Kontext.
 *
 * Liefert, ob ein Block den Nutzer für externe Anfragen (z.B. persönliche
 * Terminvorschläge in Welle D Punkt 9) blockiert, freigibt, oder kontext-
 * abhängig ist (Verbraucher entscheidet).
 *
 * Mapping:
 *   - `fixed_meeting`, `sport_hobby` → `'busy'`
 *   - `available`                    → `'available'`
 *   - `work` mit `context === 'work'` → `'available'`,
 *     mit `context === 'private'`     → `'busy'`,
 *     ohne Kontext                    → `'context'`
 *   - `interruptible`                → `'context'` (Verbraucher zeigt Hinweis)
 *   - `buffer`                       → `'context'`
 */
export function blockTypeAvailability(
  type: BlockType,
  context?: 'work' | 'private',
): 'available' | 'busy' | 'context' {
  switch (type) {
    case 'fixed_meeting':
    case 'sport_hobby':
      return 'busy';
    case 'available':
      return 'available';
    case 'work':
      if (context === 'work') return 'available';
      if (context === 'private') return 'busy';
      return 'context';
    case 'interruptible':
    case 'buffer':
      return 'context';
  }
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
