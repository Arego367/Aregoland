import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * A task list as high as N task cards WITHOUT photos (card 0.1.119, 4698):
 * photos make one card taller, never the list — the rest scrolls inside.
 * N is the person's „Aufgaben auf einmal" (2 · 3 · 4 · 5).
 *
 * The height is the sum of the first N cards it shows (cards mark themselves
 * `data-task-card`, those with a photo strip `data-photos`): rows of one list
 * may differ in height (a date tile with its year, a second line), so one
 * row's height times N would clip a taller row (6497). A card with photos
 * counts with the height of the first card without photos; when every card
 * has photos, a plain card's usual height stands in.
 */
const GAP_PX = 8;
const PLAIN_CARD_FALLBACK_PX = 104;

export default function FixedTaskList({ atOnce, children, className, label }: {
  atOnce: number;
  children: ReactNode;
  className?: string;
  /** Names the scroll region for assistive technology when it scrolls. */
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      // Only the outermost cards are rows; a card may hold marked parts inside.
      const cards = Array.from(box.querySelectorAll<HTMLElement>("[data-task-card]")).filter((c) => {
        const up = c.parentElement?.closest("[data-task-card]");
        return !up || !box.contains(up);
      });
      const plain = cards.find((c) => !c.hasAttribute("data-photos"));
      const h0 = plain ? plain.offsetHeight : PLAIN_CARD_FALLBACK_PX;
      const shown = cards.slice(0, atOnce);
      let max = (atOnce - 1) * GAP_PX;
      for (let i = 0; i < atOnce; i++) {
        const c = shown[i];
        max += c && !c.hasAttribute("data-photos") ? c.offsetHeight : h0;
      }
      box.style.maxHeight = "";
      const scrolls = box.scrollHeight > max + 1;
      box.style.maxHeight = scrolls ? `${max}px` : "";
      box.style.overflowY = scrolls ? "auto" : "";
      if (scrolls) box.setAttribute("tabindex", "0");
      else box.removeAttribute("tabindex");
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    for (const c of Array.from(box.children)) ro.observe(c);
    return () => ro.disconnect();
  });
  return (
    <div
      ref={ref}
      role={label ? "region" : undefined}
      aria-label={label}
      className={`space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-2xl ${className ?? ""}`}
    >
      {children}
    </div>
  );
}
