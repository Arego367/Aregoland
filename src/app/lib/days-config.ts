/**
 * How the „Tage" view looks (5.2): how many days side by side, which weekdays,
 * which hours. Set in Settings → Alltag → Tage-Ansicht (3300e) — the view
 * itself no longer carries a settings panel — and read by the view and the
 * home screen widget.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const DAYS_CONFIG_CHANGED_EVENT = "aregoland-calendar-days-config-changed";

const DAYS_CONFIG_KEY = localKey("aregoland_calendar_days_config", {
  stays: "device",
  why: "Spaltenzahl und Stunden-Fenster der Tage-Ansicht passen sich dem Bildschirm dieses Geräts an.",
});

export interface DaysConfig {
  count: number;          // 1–5
  selectedDays: number[]; // 0=Mo … 6=So (subset)
  startHour: number;      // 0–23 — untere Kante des sichtbaren Stunden-Fensters
  endHour: number;        // 1–24 — obere Kante (> startHour)
}

export const DEFAULT_DAYS_CONFIG: DaysConfig = { count: 3, selectedDays: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 };

export function loadDaysConfig(): DaysConfig {
  try {
    const raw = JSON.parse(readLocal(DAYS_CONFIG_KEY) ?? "null");
    if (raw && typeof raw.count === "number" && Array.isArray(raw.selectedDays)) {
      // Stunden-Fenster: clampen + sicherstellen, dass end > start (sonst Default 0–24).
      let startHour = typeof raw.startHour === "number" ? Math.max(0, Math.min(23, Math.round(raw.startHour))) : 0;
      let endHour = typeof raw.endHour === "number" ? Math.max(1, Math.min(24, Math.round(raw.endHour))) : 24;
      if (endHour <= startHour) { startHour = 0; endHour = 24; }
      // Ganze Zahl 1–5 und nur echte Wochentage 0–6, je einmal (2944b #24) —
      // ein fremder oder kaputter Stand ließe sonst die Tage-Ansicht leer laufen.
      const count = Number.isFinite(raw.count) ? Math.max(1, Math.min(5, Math.round(raw.count))) : DEFAULT_DAYS_CONFIG.count;
      const days = [...new Set((raw.selectedDays as unknown[]).filter(
        (d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6,
      ))].sort((a, b) => a - b);
      return {
        count,
        selectedDays: days.length > 0 ? days : [0],
        startHour,
        endHour,
      };
    }
  } catch { /* ignore */ }
  return DEFAULT_DAYS_CONFIG;
}

export function saveDaysConfig(cfg: DaysConfig) {
  writeLocal(DAYS_CONFIG_KEY, JSON.stringify(cfg));
  // 2944d #14: das Alltag-Widget zeigt dieselbe Tage-Anzahl — neu spiegeln.
  try { window.dispatchEvent(new Event(DAYS_CONFIG_CHANGED_EVENT)); } catch { /* kein window */ }
}

