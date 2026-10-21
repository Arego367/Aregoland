import type { ReactNode } from "react";

// Aufgabe 434c: Kanonische Hinweis-/Erklärbox. Davor erfand jede Seite ihre
// eigene `flex items-start gap-2 bg-warning-soft border border-warning/30
// rounded-lg p-2.5`-Variante (mal amber, mal pink, mal blau, mit wechselnden
// Alpha-Stufen). Hier EIN Stil, der Ton kommt aus den Farb-Rollen — keine
// harten Hex/Tailwind-Paare mehr.

import { NOTICE_TONE, type NoticeTone } from "./notice-tone";

export type { NoticeTone } from "./notice-tone";

interface NoticeBoxProps {
  /** Farb-Rolle der Box. Default „info" (neutral). */
  tone?: NoticeTone;
  /** Optionales Icon links (erbt die Ton-Farbe über currentColor). */
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Hinweis-/Erklärbox — kleine getönte Box mit optionalem Icon und Text.
 * Für „läuft nach 3 Tagen ab", FSK-Sperrgründe, Kind-Hinweise usw. Die ganze
 * Box (Icon + Text) trägt die Ton-Farbe; der Auto-Kontrast aus dem Farb-
 * Fundament hält sie in beiden Themes lesbar (WCAG-AA).
 */
export default function NoticeBox({ tone = "info", icon, children, className }: NoticeBoxProps) {
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border p-3 ${NOTICE_TONE[tone]} ${className ?? ""}`}
    >
      {icon && <span className="shrink-0 mt-0.5" aria-hidden="true">{icon}</span>}
      <div className="text-xs leading-relaxed min-w-0">{children}</div>
    </div>
  );
}
