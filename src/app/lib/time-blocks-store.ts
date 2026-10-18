/**
 * Time blocks (5.10) — load, migrate and the ONE way to store them.
 *
 * Moved out of `CalendarScreen` (3300e): Settings → Alltag → Tage-Ansicht
 * lists and edits the time blocks as well, and it stands open without the
 * Alltag screen behind it. Two copies of „store, stamp, send, re-plan the
 * reminders" would drift apart, so both call {@link persistTimeBlockList}.
 */

import type { TimeBlock, TimeBlockType, DoNotDisturbSettings } from "@/app/types";
import { readLocal, writeLocal } from "@/app/lib/local-store";
import { TIME_BLOCKS_KEY } from "@/app/lib/calendar-keys";
import { stampUpdatedAt, broadcastBlockUpsert, broadcastBlockRemove } from "@/app/lib/calendar-sync";
import { cancelBlockReminder, scheduleBlockReminder } from "@/app/lib/reminder-scheduler";
import { askNotificationPermissionOnUse } from "@/app/lib/notif-permission-ask";

export const TIME_BLOCKS_CHANGED_EVENT = "aregoland-calendar-time-blocks-changed";

/** Migrate legacy DND: merge allowedMessagers + allowedCallers → allowedContacts */
function migrateDnd(dnd?: DoNotDisturbSettings): DoNotDisturbSettings | undefined {
  if (!dnd) return undefined;
  if (dnd.allowedContacts !== undefined && !dnd.allowedMessagers && !dnd.allowedCallers) return dnd;
  const merged = new Set([...(dnd.allowedMessagers ?? []), ...(dnd.allowedCallers ?? [])]);
  return { enabled: dnd.enabled, allowedContacts: [...merged], notificationMode: dnd.notificationMode };
}

/** Migrate old TimeBlock format (single dayOfWeek, type-based) to new format */
function migrateTimeBlock(b: TimeBlock & { dayOfWeek?: number; type?: TimeBlockType }): TimeBlock {
  const base: TimeBlock = (b.daysOfWeek && b.name !== undefined && b.priority !== undefined)
    ? b
    : {
        id: b.id,
        name: b.name ?? (b.type === "work" ? "Arbeit" : b.type === "interruptible" ? "Unterbrechbar" : b.type === "buffer" ? "Puffer" : "Verfügbar"),
        daysOfWeek: b.daysOfWeek ?? (b.dayOfWeek !== undefined ? [b.dayOfWeek] : [0]),
        startTime: b.startTime,
        endTime: b.endTime,
        isInterruptible: b.isInterruptible ?? (b.type === "interruptible"),
        priority: b.priority ?? 0,
        bufferBefore: b.bufferBefore,
        bufferAfter: b.bufferAfter,
      };
  return { ...base, doNotDisturb: migrateDnd(base.doNotDisturb) };
}

export function loadTimeBlocks(): TimeBlock[] {
  try {
    const raw: TimeBlock[] = JSON.parse(readLocal(TIME_BLOCKS_KEY) ?? "[]");
    const migrated = raw.map(migrateTimeBlock);
    // Ensure unique priorities
    migrated.forEach((b, i) => { if (b.priority === 0 && i > 0) b.priority = i; });
    return migrated.sort((a, b) => a.priority - b.priority);
  } catch { return []; }
}

function saveTimeBlocks(blocks: TimeBlock[]) {
  // Re-index priorities before saving
  const indexed = blocks.map((b, i) => ({ ...b, priority: i }));
  writeLocal(TIME_BLOCKS_KEY, JSON.stringify(indexed));
  // Gleicher Event-Name wie der Sync-Empfangspfad (calendar-sync.ts), damit die
  // offene Alltag-Ansicht Block-Pillen/Picker live nachzieht (5.58). Der
  // CalendarScreen hört auch darauf, lädt aber nur neu und schreibt nicht —
  // keine Schleife.
  window.dispatchEvent(new Event(TIME_BLOCKS_CHANGED_EVENT));
}

/**
 * Store the whole list (create, change, delete and reorder look alike from
 * here): only blocks that really changed are stamped and sent, removed ones
 * are sent as removed, and every block's reminders are planned anew.
 * Returns what was stored.
 */
export function persistTimeBlockList(next: TimeBlock[]): TimeBlock[] {
  const prev = loadTimeBlocks();
  const prevById = new Map(prev.map((b) => [b.id, b] as const));
  const nextIds = new Set(next.map((b) => b.id));
  const removed = prev.map((b) => b.id).filter((id) => !nextIds.has(id));
  // 1079: nur tatsächlich geänderte / neue Blöcke stempeln + broadcasten,
  // damit Last-Write-Wins auf anderen Geräten greift ohne unnötigen Traffic.
  // 2944b #15: die Rangfolge VOR dem Vergleich neu durchzählen — so, wie
  // `saveTimeBlocks` sie ablegt. Vorher zählte erst das Speichern um, der
  // Vergleich sah beim Umsortieren keine Änderung, und die anderen Geräte
  // erfuhren die neue Reihenfolge nie.
  const stamped = next.map((b, i) => ({ ...b, priority: i })).map((b) => {
    const before = prevById.get(b.id);
    if (before && JSON.stringify({ ...before, updatedAt: undefined }) === JSON.stringify({ ...b, updatedAt: undefined })) {
      return before;
    }
    const s = stampUpdatedAt(b);
    broadcastBlockUpsert(s, before ? 'update' : 'add');
    return s;
  });
  saveTimeBlocks(stamped);
  for (const id of removed) {
    cancelBlockReminder(id).catch(() => {});
    broadcastBlockRemove(id);
  }
  for (const block of stamped) {
    cancelBlockReminder(block.id).then(() => scheduleBlockReminder(block)).catch(() => {});
  }
  // 3412: a block that now carries a reminder is the moment to ask for the
  // notification permission — not the start.
  if (stamped.some((b) => b !== prevById.get(b.id) && (b.reminders?.length ?? 0) > 0)) askNotificationPermissionOnUse();
  return stamped;
}
