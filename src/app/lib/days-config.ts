/**
 * How the „Tage" view looks (5.2): how many days side by side, which weekdays,
 * which hours. Set in Settings → Alltag → Wochenansicht (3300e) — the view
 * itself no longer carries a settings panel — and read by the view and the
 * home screen widget.
 *
 * 3897a: reading (whole days 1–7, 5006, real weekdays once each, the hour window
 * clamped) and writing run in the core (card 5, `core/src/cards/day/frame.rs`);
 * this file is the adapter. The change event stays here.
 */

import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";

export const DAYS_CONFIG_CHANGED_EVENT = "aregoland-calendar-days-config-changed";

const DAYS_CONFIG_KEY = localKey("aregoland_calendar_days_config", {
  stays: "device",
  why: "Spaltenzahl und Stunden-Fenster der Tage-Ansicht passen sich dem Bildschirm dieses Geräts an.",
});

export interface DaysConfig {
  count: number;          // 1–7 (5006)
  selectedDays: number[]; // 0=Mo … 6=So (subset)
  startHour: number;      // 0–23 — untere Kante des sichtbaren Stunden-Fensters
  endHour: number;        // 1–24 — obere Kante (> startHour)
}

// Declared here for the door list (card 0.78); the core names the key itself.
void DAYS_CONFIG_KEY;

export function loadDaysConfig(): DaysConfig {
  return askDay<DaysConfig>("days", "config", {});
}

/** One change; what it does not name stays. The core keeps the hours apart and one weekday on (4477ahd). */
export function saveDaysConfig(change: Partial<DaysConfig>) {
  actDay("days", "set", { set: change });
  // 2944d #14: das Alltag-Widget zeigt dieselbe Tage-Anzahl — neu spiegeln.
  try { window.dispatchEvent(new Event(DAYS_CONFIG_CHANGED_EVENT)); } catch { /* kein window */ }
}
