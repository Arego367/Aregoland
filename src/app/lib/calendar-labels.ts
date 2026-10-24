/**
 * The saved appointment labels (card 5.4): read, written and removed in ONE
 * place. The appointment form only picks a label (a suggestion on its label
 * field) and adds a new one on save; removing it lives in Einstellungen →
 * Alltag (3693, 0.1.32 „choosing and managing apart") — both use this file.
 */
import { readLocal, writeLocal } from "@/app/lib/local-store";
import { LABELS_KEY } from "@/app/lib/calendar-keys";
import { broadcastLabelRemove } from "@/app/lib/calendar-sync";
import type { CalendarLabel } from "@/app/types";

export function loadLabels(): CalendarLabel[] {
  try {
    const raw = readLocal(LABELS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as CalendarLabel[]) : [];
  } catch { return []; }
}

export function saveLabels(labels: CalendarLabel[]): void {
  writeLocal(LABELS_KEY, JSON.stringify(labels));
}

/** Remove one saved label here and on the own other devices. */
export function removeLabel(labelId: string): CalendarLabel[] {
  const rest = loadLabels().filter((l) => l.id !== labelId);
  saveLabels(rest);
  broadcastLabelRemove(labelId);
  return rest;
}
