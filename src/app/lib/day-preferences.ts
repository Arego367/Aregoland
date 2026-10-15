/**
 * Alltag-spezifische Nutzer-Präferenzen (1155c).
 *
 * Aktueller Bestand:
 *  - `dayWidgetFilter` — welche Eintrag-Arten das Homescreen-Widget zeigt
 *    (Termine / Aufgaben / Listen). Android kann IM Widget kaum live umschalten;
 *    diese App-Einstellung ist der machbare Weg — sie filtert den Schnappschuss
 *    (siehe day-widget.ts) und gilt für alle Widget-Instanzen gleich.
 *
 * „Sachen standardmäßig zu/auf" gibt es nicht mehr (3300e): ob eine Karte beim
 * Öffnen auf- oder zugeklappt ist, steht jetzt pro Karte in Einstellungen →
 * Alltag → Alltag-Ansicht (`day-layout.ts`). Der alte Schlüssel wird nur noch
 * einmal gelesen, als Anfangs-Stand dieser Karten.
 *
 * Persistiert pro Gerät in localStorage. Änderungen feuern
 * `aregoland-day-preferences-changed`, damit Settings und die Widget-Spiegelung
 * synchron bleiben, ohne über `storage` zu warten.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";

/** Only read once, as the starting state of the Alltag cards (`day-layout.ts`). */
export const DAY_COLLAPSE_LEGACY_KEY = localKey("aregoland_day_collapse_default", {
  stays: "unserved",
  why: "Die Vorliebe „offen oder zugeklappt“ gehört dem Menschen, liegt aber nur auf diesem Gerät.",
});
export const DAY_PREFERENCES_EVENT = "aregoland-day-preferences-changed";

// ── Homescreen-Widget: welche Arten zeigen (Termine / Aufgaben / Listen) ──────

/** `events` deckt Termine UND Geburtstage ab (beide sind Kalender-Einträge). */
export interface DayWidgetFilter {
  events: boolean;
  tasks: boolean;
  lists: boolean;
}

export const DAY_WIDGET_FILTER_KEY = localKey("aregoland_day_widget_filter", {
  stays: "device",
  why: "Der Filter des Startbildschirm-Widgets dieses Geräts.",
});

export const DEFAULT_DAY_WIDGET_FILTER: DayWidgetFilter = {
  events: true,
  tasks: true,
  lists: true,
};

export function loadDayWidgetFilter(): DayWidgetFilter {
  if (typeof localStorage === "undefined") return DEFAULT_DAY_WIDGET_FILTER;
  try {
    const raw = localStorage.getItem(DAY_WIDGET_FILTER_KEY);
    if (!raw) return DEFAULT_DAY_WIDGET_FILTER;
    const parsed = JSON.parse(raw) as Partial<DayWidgetFilter>;
    return {
      events: parsed.events !== false,
      tasks: parsed.tasks !== false,
      lists: parsed.lists !== false,
    };
  } catch {
    return DEFAULT_DAY_WIDGET_FILTER;
  }
}

export function saveDayWidgetFilter(value: DayWidgetFilter): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(DAY_WIDGET_FILTER_KEY, JSON.stringify(value));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(DAY_PREFERENCES_EVENT));
  }
}
