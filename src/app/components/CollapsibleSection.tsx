import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

// Aufgabe 1338: Zentrale aufklappbare Sektion. Vorher gab es drei Varianten:
// - `SettingsSection` lokal in SpacesScreen.tsx (schmal, kein Container, Chevron 14)
// - `HouseAccordion`/`ColorSection` lokal in HausSettingsTab.tsx (breit, mit Card und Tile, Chevron 18)
// - Plus diverse Pill-Sections in CalendarScreen mit eigener Render-Logik.
// Hier ist beides als `variant`-Prop verfuegbar. Animation ist einheitlich
// 0.18 s height/opacity via motion/react — gleiche Auf-/Zu-Geste fuer alle.

export type SectionVariant = "slim" | "card" | "inline";

interface CollapsibleSectionBaseProps {
  variant?: SectionVariant;
  /** Optionaler Untertitel (nur sinnvoll in `variant="card"`). */
  subtitle?: string;
  /**
   * Kurzer Stand rechts neben dem Titel (z.B. „3 von 7 Tagen", „08:00–20:00").
   * Sagt zugeklappt, was drin steht — sonst muss man erst aufklappen, um zu
   * sehen, ob etwas eingestellt ist. Nur `variant="inline"`.
   */
  summary?: string;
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
  /**
   * Bedienelement links VOR dem Aufklapp-Knopf (0.1.36) — z.B. ein Ziehgriff
   * zum Umsortieren. Geschwister des Knopfes, nie darin: ein Knopf im Knopf ist
   * ungueltig, und so bleibt jedes Element fuer sich anklickbar und benannt.
   * Hoechstens EIN Bedienelement; mehr gehoert in ein Menue (0.1.33).
   */
  headerStart?: ReactNode;
  /**
   * Bedienelement rechts HINTER dem Pfeil (0.1.36) — z.B. Loeschen. Gleiche
   * Regeln wie `headerStart`. Ohne Inhalt gibt es die Zone nicht (kein leerer
   * Platzhalter, keine verschobene Zeile).
   */
  headerEnd?: ReactNode;
}

/**
 * Der Titel darf fertig gebauter Inhalt sein (Zeile mit Symbol, zweizeiliger
 * Eintrag). Ist er kein reiner Text, ist `ariaLabel` PFLICHT — sonst haette der
 * Aufklapp-Knopf keinen verlaesslichen Namen. Der Typ erzwingt das, statt es nur
 * zu dokumentieren (gleiches Muster wie beim Eingabefeld, 0.1.37).
 *
 * NICHT im Titel: Knoepfe, Links, Felder — er sitzt IM Aufklapp-Knopf.
 * Bedienbares gehoert in `headerStart`/`headerEnd`.
 */
type CollapsibleSectionTitleProps =
  | { title: string; ariaLabel?: string }
  | { title: ReactNode; ariaLabel: string };

type CollapsibleSectionProps = CollapsibleSectionBaseProps & CollapsibleSectionTitleProps;

// Aufgabe 434c: Farb-Rollen statt harter Grau-Paare.
const CONTAINER: Record<SectionVariant, string> = {
  slim: "overflow-hidden",
  card: "bg-surface rounded-2xl border border-line overflow-hidden",
  // `inline` sitzt MITTEN in einem Formular, einer Liste oder einer Karte:
  // kein eigener Kasten, keine eigene Fläche, keine Rundung. Genau dieser Fall
  // fehlte und wurde darum überall selbst gebaut (0.1.36).
  inline: "",
};

const HEADER: Record<SectionVariant, string> = {
  slim: "flex-1 min-w-0 flex items-center gap-3 px-4 py-3.5 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent transition-colors text-start min-h-[44px]",
  card: "flex-1 min-w-0 flex items-center gap-3 p-3 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent transition-colors text-start min-h-[44px]",
  inline:
    "flex-1 min-w-0 flex items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors text-start min-h-[44px]",
};

/**
 * Die Kopfzeile ist eine Reihe aus drei Zonen (0.1.36): `headerStart`, der
 * Aufklapp-Knopf (nimmt die ganze uebrige Breite) und `headerEnd`. Die Reihe
 * traegt den Aussenabstand der Rand-Zonen, damit sie am Rand nicht kleben.
 */
const HEADER_ROW: Record<SectionVariant, string> = {
  slim: "flex items-center pe-2",
  card: "flex items-center pe-2",
  inline: "flex items-center",
};

const CHEVRON_SIZE: Record<SectionVariant, number> = {
  slim: 14,
  card: 18,
  inline: 14,
};

export default function CollapsibleSection({
  variant = "slim",
  title,
  ariaLabel,
  subtitle,
  summary,
  leading,
  isOpen,
  onToggle,
  children,
  visible = true,
  className,
  titleClassName,
  headerStart,
  headerEnd,
}: CollapsibleSectionProps) {
  // Der Baustein besitzt die Verbindung Kopf ↔ Inhalt (0.1.36): eine
  // Sprachausgabe soll am Kopf erfahren, WAS sich da auf- und zuklappt.
  const contentId = useId();
  if (!visible) return null;

  const chevronClass =
    variant === "slim" || variant === "inline"
      ? `transition-all ${isOpen ? "rotate-180 text-accent" : "text-fg-muted"}`
      : `text-fg-muted transition-transform shrink-0 ${isOpen ? "rotate-180" : ""}`;

  const showInnerBorder = variant === "card";

  const titleClass =
    titleClassName ??
    (variant === "card"
      ? "font-medium text-fg truncate"
      : "text-sm font-semibold text-fg truncate");

  // Tastatur-Reihenfolge = Lese-Reihenfolge (0.1.36): headerStart, Knopf,
  // headerEnd. Das ergibt sich aus der DOM-Reihenfolge — kein tabIndex noetig.
  return (
    <div className={className ?? CONTAINER[variant]}>
      <div className={HEADER_ROW[variant]}>
        {headerStart && <div className="shrink-0 ps-2">{headerStart}</div>}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={contentId}
          aria-label={ariaLabel}
          className={HEADER[variant]}
        >
          {leading && (
            <div className={variant === "slim" ? "text-fg-muted shrink-0" : "shrink-0"}>{leading}</div>
          )}
          <div className="flex-1 min-w-0">
            {/* Reiner Text bekommt den Titel-Stil; fertig gebauter Inhalt bringt
                sein Aussehen selbst mit (dann ist `ariaLabel` Pflicht). */}
            {typeof title === "string" ? (
              <div className={titleClass}>{title}</div>
            ) : (
              title
            )}
            {subtitle && variant === "card" && (
              <div className="text-xs text-fg-muted truncate">{subtitle}</div>
            )}
          </div>
          {/* Stand als TEXT, nicht nur farbig (0.3) — zugeklappt sichtbar, was
              eingestellt ist. `aria-hidden` nicht: die Sprachausgabe liest ihn
              als Teil des Kopfes mit. */}
          {summary && variant === "inline" && (
            <span className="text-xs text-fg-muted truncate shrink-0">{summary}</span>
          )}
          <ChevronDown size={CHEVRON_SIZE[variant]} className={chevronClass} aria-hidden="true" />
        </button>
        {headerEnd && <div className="shrink-0">{headerEnd}</div>}
      </div>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            id={contentId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className={`overflow-hidden ${showInnerBorder ? "border-t border-line" : ""}`}
          >
            {variant === "slim" && <div className="px-4 pb-4 pt-1 space-y-3">{children}</div>}
            {/* `inline` sitzt schon in einem Kasten — kein zweiter Innenabstand
                an den Seiten, nur Luft nach oben. */}
            {variant === "inline" && <div className="pt-2 space-y-3">{children}</div>}
            {variant === "card" && children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
