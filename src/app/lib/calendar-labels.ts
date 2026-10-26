/**
 * The saved appointment labels (card 5.4): read, written and removed in ONE
 * place. The appointment form only picks a label (a suggestion on its label
 * field) and adds a new one on save; removing it lives in Einstellungen →
 * Alltag (3693, 0.1.32 „choosing and managing apart") — both use this file.
 *
 * 3897a: reading, writing and removing run in the core (card 5,
 * `core/src/cards/day/frame.rs`); this file is the adapter. The removal's
 * distribution to the own devices stays here.
 */
import { LABELS_KEY } from "@/app/lib/calendar-keys";
import { broadcastLabelRemove } from "@/app/lib/calendar-sync";
import { actDay, askDay } from "@/app/lib/day-core";
import type { CalendarLabel } from "@/app/types";

// Declared in `calendar-keys.ts` for the door list (card 0.78); the core names the key itself.
void LABELS_KEY;

export function loadLabels(): CalendarLabel[] {
  return askDay<CalendarLabel[]>("labels", "load", {});
}

export function saveLabels(labels: CalendarLabel[]): void {
  actDay("labels", "save", { labels });
}

/** Remove one saved label here and on the own other devices. */
export function removeLabel(labelId: string): CalendarLabel[] {
  const rest = actDay<CalendarLabel[]>("labels", "remove", { id: labelId });
  broadcastLabelRemove(labelId);
  return rest;
}
