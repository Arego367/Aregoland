import { useSyncExternalStore } from "react";
import { todayLocal } from "@/app/lib/calendar-grid";

/**
 * Today's local date (YYYY-MM-DD), live (Support #99).
 *
 * A screen that read `new Date()` once at mount keeps that day for as long as it
 * stays mounted — and the app stays mounted for days: it is only sent to the
 * background. The Alltag view opened in the evening still showed that evening's
 * day the next morning, and today's appointment, whose reminder had just rung,
 * was not on it.
 *
 * The value changes at local midnight (a timer to the next one) and is read again
 * whenever the app comes back to the front — a timer does not run while the app
 * sleeps, and the time zone may have changed meanwhile.
 */
export function subscribeToday(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (timer !== undefined) clearTimeout(timer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    timer = setTimeout(() => {
      onChange();
      arm();
    }, Math.max(1000, next.getTime() - now.getTime()));
  };
  const wake = () => {
    if (document.visibilityState === "hidden") return;
    onChange();
    arm();
  };
  arm();
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  window.addEventListener("pageshow", wake);
  return () => {
    if (timer !== undefined) clearTimeout(timer);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("focus", wake);
    window.removeEventListener("pageshow", wake);
  };
}

export function useToday(): string {
  return useSyncExternalStore(subscribeToday, todayLocal, todayLocal);
}
