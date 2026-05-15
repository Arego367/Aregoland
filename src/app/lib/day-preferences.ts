/**
 * Alltag-spezifische Nutzer-Präferenzen (1155c).
 *
 * Aktueller Bestand: `dayCollapseDefault` — Default-Zustand der Bubble-Container
 * im DayView (offen oder zugeklappt). Persistiert pro Gerät in localStorage,
 * separat von der Identität (kein Cross-Device-Sync). Änderungen feuern
 * `aregoland-day-preferences-changed`, damit DayView und Settings synchron
 * bleiben, ohne über `storage` zu warten.
 */

export type DayCollapseDefault = "open" | "collapsed";

export const DAY_COLLAPSE_DEFAULT_KEY = "aregoland_day_collapse_default";
export const DAY_COLLAPSE_DEFAULT_EVENT = "aregoland-day-preferences-changed";

export function loadDayCollapseDefault(): DayCollapseDefault {
  if (typeof localStorage === "undefined") return "open";
  const raw = localStorage.getItem(DAY_COLLAPSE_DEFAULT_KEY);
  return raw === "collapsed" ? "collapsed" : "open";
}

export function saveDayCollapseDefault(value: DayCollapseDefault): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(DAY_COLLAPSE_DEFAULT_KEY, value);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(DAY_COLLAPSE_DEFAULT_EVENT));
  }
}
