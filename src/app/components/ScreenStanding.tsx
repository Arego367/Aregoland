/**
 * 4433g (card 0 App Module 0.136 „Ladezeiten"): rendered inside the app's
 * screen Suspense beside the screen, keyed by it. React commits it together
 * with the screen — i.e. only once the screen's piece is loaded and rendered —
 * and two frames later the screen stands on the display. That moment goes to
 * the probe „Ladezeiten" as the screen's opening time. Renders nothing.
 */
import { useEffect } from "react";
import { noteScreenStanding } from "@/app/lib/load-times";

export function ScreenStanding({ screen }: { screen: string }): null {
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => { noteScreenStanding(screen); });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [screen]);
  return null;
}
