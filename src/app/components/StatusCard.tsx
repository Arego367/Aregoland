import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

// Aufgabe 434c: Kanonische Status-Karte. Davor malte jede Seite ihren eigenen
// Status-Block (Verifizierungs-Stand, Sicherheits-Status, Verzeichnis-Status)
// mit eigenem Rahmen, eigener Tönung und harten Farb-Paaren. Hier EIN Stil;
// der Ton kommt aus den Farb-Rollen.

export type StatusTone = "neutral" | "accent" | "warning" | "danger";

interface ToneStyle {
  box: string;
  icon: string;
}

// Weiche Tönung als Fläche + gleicher Ton als Rand; das Icon trägt die volle
// Ton-Farbe, Titel bleibt neutral (text-fg), Beschreibung gemutet.
const TONE: Record<StatusTone, ToneStyle> = {
  neutral: { box: "bg-surface border-line", icon: "text-fg-muted" },
  accent: { box: "bg-accent-soft border-accent/30", icon: "text-accent" },
  warning: { box: "bg-warning-soft border-warning/30", icon: "text-warning" },
  danger: { box: "bg-danger-soft border-danger/30", icon: "text-danger" },
};

interface StatusCardProps {
  /** Farb-Rolle des Status. Default „neutral". */
  tone?: StatusTone;
  /** Status-Icon links (erbt die Ton-Farbe). */
  icon: ReactNode;
  title: string;
  description?: string;
  /** Optionaler Knopf/Inhalt rechts (z.B. „Jetzt prüfen"). */
  action?: ReactNode;
  /** 5042: optional line under the description (e.g. why the action is off). */
  children?: ReactNode;
  className?: string;
  /** 6945: where the card gets less room than it needs, its text scrolls and icon and action stay. */
  textScrolls?: boolean;
  /** 4477agc: sign, title and action on one middle line; for a card whose text is one line. */
  middle?: boolean;
  /** 6791: the whole card is a button with an arrow; then without `action` and `children`. */
  onOpen?: () => void;
}

/**
 * Status-Karte — Icon + Titel + optionale Beschreibung, getönt nach Status
 * (neutral / Akzent / Warnung / Gefahr). Optional ein Knopf rechts. Der Auto-
 * Kontrast aus dem Farb-Fundament hält Icon und Text in beiden Themes lesbar.
 */
export default function StatusCard({
  tone = "neutral",
  icon,
  title,
  description,
  action,
  className,
  children,
  textScrolls = false,
  middle = false,
  onOpen,
}: StatusCardProps) {
  const s = TONE[tone];
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className={`w-full text-start flex items-start gap-3 rounded-2xl border p-4 hover:brightness-110 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${s.box} ${className ?? ""}`}
      >
        <span className={`shrink-0 ${s.icon}`} aria-hidden="true">{icon}</span>
        <span className="flex-1 min-w-0">
          <span data-status-title="" className="block text-sm font-semibold text-fg">{title}</span>
          {description && <span className="block text-xs text-fg-muted mt-1 leading-relaxed">{description}</span>}
        </span>
        <ChevronRight size={20} className="text-fg-muted shrink-0 self-center rtl:rotate-180" aria-hidden="true" />
      </button>
    );
  }
  const align = middle ? "items-center" : "items-start";
  const sign = <span className={`shrink-0 ${s.icon}`} aria-hidden="true">{icon}</span>;
  const text = (
    <div className={`flex-1 min-w-0 ${textScrolls ? "self-stretch overflow-y-auto hyphens-auto break-words" : ""}`}>
      <div data-status-title="" className="text-sm font-semibold text-fg">{title}</div>
      {description && <div className="text-xs text-fg-muted mt-1 leading-relaxed">{description}</div>}
      {children}
    </div>
  );
  // 7295: the text keeps room for its words (16 digits wide, the sign included; `ch`, because
  // Android's text size enlarges it and leaves `em` and `rem` as they are); where the
  // action no longer fits beside that (large text), it stands below, as wide as the card.
  if (action && !textScrolls) {
    return (
      <div className={`flex flex-wrap ${align} gap-3 rounded-2xl border p-4 ${s.box} ${className ?? ""}`}>
        <div className={`flex ${align} gap-3 grow-[1000] basis-0 min-w-[min(100%,16ch)] text-sm`}>{sign}{text}</div>
        <div className="grow shrink-0 max-w-full [&>button]:w-full">{action}</div>
      </div>
    );
  }
  return (
    <div className={`flex ${align} gap-3 rounded-2xl border p-4 ${s.box} ${className ?? ""}`}>
      {sign}
      {text}
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
