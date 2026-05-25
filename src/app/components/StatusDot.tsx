// Aufgabe 1338: Avatar-Overlay-Dot (Online-Status, Aufgaben-Status). Vorher
// haetten ChatScreen, DayView u. a. ihr eigenes `absolute -bottom-0.5 -right-0.5
// w-X h-X rounded-full border-Y border-gray-900`-Pattern gerendert — mit
// uneinheitlicher Groesse (2.5 vs 3.5) und Border-Staerke (1 vs 2). Hier ist
// das Pattern einmal definiert; Aufrufer setzen `size` und Farbe.

import type { ReactNode } from "react";

export type StatusDotSize = "sm" | "md";

interface StatusDotProps {
  /** sm = 10x10, border 1px (in Listen-Avataren); md = 14x14, border 2px (in Chat-Header). */
  size?: StatusDotSize;
  /** Ton-Klasse fuer den Punkt (z.B. "bg-green-500", "bg-amber-500"). */
  tone: string;
  /** Optionales Mini-Icon/Glyphe (z.B. "✓") — rendert zentriert im Dot. */
  children?: ReactNode;
  /** Screenreader-Beschreibung, z.B. "Online" / "Offline" / "Erledigt". */
  ariaLabel?: string;
}

const SIZE_CLASSES: Record<StatusDotSize, string> = {
  sm: "w-2.5 h-2.5 border border-gray-900 text-[7px]",
  md: "w-3.5 h-3.5 border-2 border-gray-900 text-[9px]",
};

export default function StatusDot({ size = "md", tone, children, ariaLabel }: StatusDotProps) {
  return (
    <span
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={`absolute -right-0.5 -bottom-0.5 rounded-full flex items-center justify-center text-white shrink-0 ${SIZE_CLASSES[size]} ${tone}`}
    >
      {children}
    </span>
  );
}
