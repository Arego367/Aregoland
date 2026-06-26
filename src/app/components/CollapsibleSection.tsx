import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

// Aufgabe 1338: Zentrale aufklappbare Sektion. Vorher gab es drei Varianten:
// - `SettingsSection` lokal in SpacesScreen.tsx (schmal, kein Container, Chevron 14)
// - `HouseAccordion`/`ColorSection` lokal in HausSettingsTab.tsx (breit, mit Card und Tile, Chevron 18)
// - Plus diverse Pill-Sections in CalendarScreen mit eigener Render-Logik.
// Hier ist beides als `variant`-Prop verfuegbar. Animation ist einheitlich
// 0.18 s height/opacity via motion/react — gleiche Auf-/Zu-Geste fuer alle.

export type SectionVariant = "slim" | "card";

interface CollapsibleSectionProps {
  variant?: SectionVariant;
  /** Sichtbarer Titel. */
  title: string;
  /** Optionaler Untertitel (nur sinnvoll in `variant="card"`). */
  subtitle?: string;
  /**
   * Optionales Leading-Element (links neben dem Titel):
   * - `variant="slim"`: kleines Icon (z.B. lucide Users).
   * - `variant="card"`: 40×40-Tile mit Gradient, das der Aufrufer baut.
   */
  leading?: ReactNode;
  /** Auf/Zu-State. */
  isOpen: boolean;
  /** Wird beim Klick auf den Header aufgerufen. */
  onToggle: () => void;
  /** Inhalt im aufgeklappten Zustand. */
  children: ReactNode;
  /** Nicht rendern, wenn false. */
  visible?: boolean;
  /** Klasse fuer den Container — uebersteuert den variant-Default. */
  className?: string;
  /** Override fuer den Titel-Stil (z.B. uppercase-Trenner). */
  titleClassName?: string;
}

// Aufgabe 434c: Farb-Rollen statt harter Grau-Paare.
const CONTAINER: Record<SectionVariant, string> = {
  slim: "overflow-hidden",
  card: "bg-surface rounded-2xl border border-line overflow-hidden",
};

const HEADER: Record<SectionVariant, string> = {
  slim: "w-full flex items-center gap-3 px-4 py-3.5 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent transition-colors text-start min-h-[44px]",
  card: "w-full flex items-center gap-3 p-3 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent transition-colors text-start min-h-[44px]",
};

const CHEVRON_SIZE: Record<SectionVariant, number> = {
  slim: 14,
  card: 18,
};

export default function CollapsibleSection({
  variant = "slim",
  title,
  subtitle,
  leading,
  isOpen,
  onToggle,
  children,
  visible = true,
  className,
  titleClassName,
}: CollapsibleSectionProps) {
  if (!visible) return null;

  const chevronClass =
    variant === "slim"
      ? `transition-all ${isOpen ? "rotate-180 text-accent" : "text-fg-muted"}`
      : `text-fg-muted transition-transform shrink-0 ${isOpen ? "rotate-180" : ""}`;

  const showInnerBorder = variant === "card";

  const titleClass =
    titleClassName ??
    (variant === "slim"
      ? "text-sm font-semibold text-fg truncate"
      : "font-medium text-fg truncate");

  return (
    <div className={className ?? CONTAINER[variant]}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className={HEADER[variant]}
      >
        {leading && (
          <div className={variant === "slim" ? "text-fg-muted shrink-0" : "shrink-0"}>{leading}</div>
        )}
        <div className="flex-1 min-w-0">
          <div className={titleClass}>{title}</div>
          {subtitle && variant === "card" && (
            <div className="text-xs text-fg-muted truncate">{subtitle}</div>
          )}
        </div>
        <ChevronDown size={CHEVRON_SIZE[variant]} className={chevronClass} aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className={`overflow-hidden ${showInnerBorder ? "border-t border-line" : ""}`}
          >
            {variant === "slim" ? (
              <div className="px-4 pb-4 pt-1 space-y-3">{children}</div>
            ) : (
              children
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
