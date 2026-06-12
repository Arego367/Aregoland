import type { ReactNode } from "react";

// Aufgabe 434c: Kanonische Hinweis-/Erklärbox. Davor erfand jede Seite ihre
// eigene `flex items-start gap-2 bg-amber-500/10 border border-amber-500/20
// rounded-lg p-2.5`-Variante (mal amber, mal pink, mal blau, mit wechselnden
// Alpha-Stufen). Hier EIN Stil, der Ton kommt aus den Farb-Rollen — keine
// harten Hex/Tailwind-Paare mehr.

export type NoticeTone = "info" | "accent" | "warning" | "danger";

// Pro Ton: weiche Tönung als Fläche + gleicher Ton als Rand + als Text-/Icon-
// Farbe. „info" ist neutral (gemuteter Text auf der zweiten Fläche).
const TONE: Record<NoticeTone, string> = {
  info: "bg-surface-2 border-line text-fg-muted",
  accent: "bg-accent-soft border-accent/30 text-accent",
  warning: "bg-warning-soft border-warning/30 text-warning",
  danger: "bg-danger-soft border-danger/30 text-danger",
};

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
      className={`flex items-start gap-2 rounded-lg border p-3 ${TONE[tone]} ${className ?? ""}`}
    >
      {icon && <span className="shrink-0 mt-0.5" aria-hidden="true">{icon}</span>}
      <div className="text-xs leading-relaxed min-w-0">{children}</div>
    </div>
  );
}
