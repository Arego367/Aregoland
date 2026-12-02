/**
 * Time blocks (5.10) — load, migrate and the ONE way to store them.
 *
 * Moved out of `CalendarScreen` (3300e): Settings → Alltag → Wochenansicht
 * lists and edits the time blocks as well, and it stands open without the
 * Alltag screen behind it. Two copies of „store, stamp, send, re-plan the
 * reminders" would drift apart, so both call {@link persistTimeBlockList}.
 *
 * Since 4460e the rules — reading and migrating the stored list, the order,
 * which blocks of a new list changed, were added or removed, whether the
 * notification permission is asked — are card 5's in the core (part
 * `blocks`, `core/src/cards/day/block_list.rs`). This file keeps the store
 * key's read and write, the change event, the stamp, the sending, the
 * reminders and the permission ask, called in the same order as before.
 */

import type { TimeBlock } from "@/app/types";
import { readLocal, writeLocal } from "@/app/lib/local-store";
import { TIME_BLOCKS_KEY } from "@/app/lib/calendar-keys";
import { stampUpdatedAt, broadcastBlockUpsert, broadcastBlockRemove } from "@/app/lib/calendar-sync";
import { cancelBlockReminder, scheduleBlockReminder } from "@/app/lib/reminder-scheduler";
import { askNotificationPermissionOnUse } from "@/app/lib/notif-permission-ask";
import { askDay } from "@/app/lib/day-core";

export const TIME_BLOCKS_CHANGED_EVENT = "aregoland-calendar-time-blocks-changed";

export function loadTimeBlocks(): TimeBlock[] {
  return askDay<TimeBlock[]>("blocks", "storedList", { raw: readLocal(TIME_BLOCKS_KEY) ?? undefined });
}

function saveTimeBlocks(blocks: TimeBlock[]) {
  // The core counted the order anew (priority = place).
  writeLocal(TIME_BLOCKS_KEY, JSON.stringify(blocks));
  // Gleicher Event-Name wie der Sync-Empfangspfad (calendar-sync.ts), damit die
  // offene Tagesansicht Block-Pillen/Picker live nachzieht (5.58). Der
  // CalendarScreen hört auch darauf, lädt aber nur neu und schreibt nicht —
  // keine Schleife.
  window.dispatchEvent(new Event(TIME_BLOCKS_CHANGED_EVENT));
}

type PersistItem = { keep: number } | { block: TimeBlock; op: "add" | "update" };

/**
 * Store the whole list (create, change, delete and reorder look alike from
 * here): only blocks that really changed are stamped and sent (1079; the
 * order counted anew before the comparison, 2944b #15), removed ones are
 * sent as removed, and every block's reminders are planned anew. Returns
 * what was stored.
 */
export function persistTimeBlockList(next: TimeBlock[]): TimeBlock[] {
  const prev = loadTimeBlocks();
  const plan = askDay<{ items: PersistItem[]; removed: string[]; ask: boolean }>("blocks", "persistPlan", { prev, next });
  const stamped = plan.items.map((it) => {
    if ("keep" in it) return prev[it.keep];
    const s = stampUpdatedAt(it.block);
    broadcastBlockUpsert(s, it.op);
    return s;
  });
  saveTimeBlocks(stamped);
  for (const id of plan.removed) {
    cancelBlockReminder(id).catch(() => {});
    broadcastBlockRemove(id);
  }
  for (const block of stamped) {
    cancelBlockReminder(block.id).then(() => scheduleBlockReminder(block)).catch(() => {});
  }
  // 3412: a block that now carries a reminder is the moment to ask for the
  // notification permission — not the start.
  if (plan.ask) askNotificationPermissionOnUse();
  return stamped;
}
