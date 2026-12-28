import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "@/app/components/ui/motion";

// Aufgabe 1338: Zentrale aufklappbare Sektion. Vorher gab es drei Varianten:
// - `SettingsSection` lokal in SpacesScreen.tsx (schmal, kein Container, Chevron 14)
// - `HouseAccordion`/`ColorSection` lokal in HausSettingsTab.tsx (breit, mit Card und Tile, Chevron 18)
// - Plus diverse Pill-Sections in CalendarScreen mit eigener Render-Logik.
// Hier ist beides als `variant`-Prop verfuegbar. Animation ist einheitlich
// 0.18 s height/opacity via ui/motion — gleiche Auf-/Zu-Geste fuer alle.

export type SectionVariant = "slim" | "card" | "inline";

interface CollapsibleSectionBaseProps {
  variant?: SectionVariant;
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

/**
 * Props der `SectionRow` — dieselben wie beim Aufklapper, abzueglich alles
 * dessen, was mit dem Auf- und Zuklappen zu tun hat (`isOpen`, `onToggle`,
 * `summary`, `children`, `ariaLabel`). Ein freier Titel braucht hier KEIN
 * `ariaLabel`: die Zeile ist kein Bedienelement und hat darum keinen Namen zu
 * tragen.
 */
export type SectionRowProps = Omit<
  CollapsibleSectionBaseProps,
  "isOpen" | "onToggle" | "summary" | "children"
> & { title: ReactNode };

// Aufgabe 434c: Farb-Rollen statt harter Grau-Paare.
const CONTAINER: Record<SectionVariant, string> = {
  slim: "overflow-hidden",
  card: "bg-surface rounded-2xl border border-line overflow-hidden",
  // `inline` sitzt MITTEN in einem Formular, einer Liste oder einer Karte:
  // kein eigener Kasten, keine eigene Fläche, keine Rundung. Genau dieser Fall
  // fehlte und wurde darum überall selbst gebaut (0.1.36).
  inline: "",
};

/**
 * NUR die Geometrie der Zeilen-Mitte — Breite, Ausrichtung, Innenabstand,
 * Mindesthoehe. Bewusst getrennt von den Knopf-Eigenschaften darunter, damit
 * `CollapsibleSection` und `SectionRow` (0.1.36) dieselbe Zeilen-Grundlage
 * teilen: eine Liste, in der nur MANCHE Zeilen aufklappen, darf keine zwei
 * Bauarten mit unterschiedlicher Hoehe und unterschiedlichen Abstaenden haben.
 * Es gibt die Geometrie darum nur EINMAL.
 */
const HEADER_LAYOUT: Record<SectionVariant, string> = {
  slim: "flex-1 min-w-0 flex items-center gap-3 px-4 py-3.5 text-start min-h-[44px]",
  card: "flex-1 min-w-0 flex items-center gap-3 p-3 text-start min-h-[44px]",
  inline: "flex-1 min-w-0 flex items-center gap-2 rounded-lg text-start min-h-[44px]",
};

/**
 * Was nur ein KNOPF traegt: Hover-Faerbung und Fokus-Ring. Eine Zeile ohne
 * etwas zum Aufklappen bekommt das nicht — sie ist nichts zum Druecken.
 */
const HEADER_FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const HEADER_INTERACTIVE = `hover:bg-surface-2 ${HEADER_FOCUS} transition-colors`;

const HEADER: Record<SectionVariant, string> = {
  slim: `${HEADER_LAYOUT.slim} ${HEADER_INTERACTIVE}`,
  // `card`: die Faerbung sitzt an der REIHE, nicht am Knopf (0.1.5
  // „Open-header band") — sonst endet das Band vor dem `pe-2` der Reihe und
  // neben dem Pfeil bleibt ein weisser Streifen (2837).
  card: `${HEADER_LAYOUT.card} ${HEADER_FOCUS}`,
  inline: `${HEADER_LAYOUT.inline} ${HEADER_INTERACTIVE}`,
};

/**
 * Das Kopf-Band der offenen `card` (0.1.5 „Open-header band"): von Kartenrand
 * zu Kartenrand, ueber `headerStart`, Knopf, `headerEnd` und den Endabstand
 * der Reihe. Hover faerbt dieselbe Flaeche, aber nur ueber dem Aufklapp-Knopf
 * selbst — nicht ueber einem Rand-Knopf, der etwas anderes tut.
 */
function cardRowState(isOpen: boolean): string {
  return `transition-colors ${isOpen ? "bg-surface-2" : "has-[>button:hover]:bg-surface-2"}`;
}

const TITLE: Record<SectionVariant, string> = {
  slim: "text-sm font-semibold text-fg",
  card: "font-medium text-fg",
  inline: "text-sm font-semibold text-fg",
};

/** 6972: a long title runs onto a second line, then three dots — in every variant, own style or not. */
const TITLE_WRAP = "line-clamp-2 leading-tight wrap-anywhere";

/**
 * Das geteilte Zeilen-Stueck von `CollapsibleSection` UND `SectionRow` (0.1.36).
 * Es gibt die Kopfzeile damit nur EINMAL: derselbe Container je Variante,
 * dieselben drei Zonen, dieselben Innenabstaende, dieselbe Mindesthoehe. Eine
 * Liste, in der nur MANCHE Zeilen aufklappen, kann so nicht zwei Bauarten mit
 * unterschiedlicher Geometrie mischen — es gibt keine zweite Stelle, an der
 * sie auseinanderlaufen koennte.
 *
 * `middle` ist der einzige Unterschied: beim Aufklapper ein `<button>` mit
 * Pfeil, bei der Zeile ein `<div>` ohne. `below` traegt den aufklappenden
 * Inhalt und bleibt bei der Zeile leer.
 */
function SectionRowShell({
  variant,
  className,
  headerStart,
  headerEnd,
  middle,
  below,
  rowState,
}: {
  variant: SectionVariant;
  className?: string;
  /** Zustands-Faerbung der Kopf-Reihe (nur der Aufklapper, `card`). */
  rowState?: string;
  headerStart?: ReactNode;
  headerEnd?: ReactNode;
  middle: ReactNode;
  below?: ReactNode;
}) {
  return (
    <div className={className ?? CONTAINER[variant]}>
      {/* Tastatur-Reihenfolge = Lese-Reihenfolge (0.1.36): headerStart, Mitte,
          headerEnd. Das ergibt sich aus der DOM-Reihenfolge — kein tabIndex. */}
      <div className={rowState ? `${HEADER_ROW[variant]} ${rowState}` : HEADER_ROW[variant]}>
        {headerStart && <div className="shrink-0 ps-2">{headerStart}</div>}
        {middle}
        {headerEnd && <div className="shrink-0">{headerEnd}</div>}
      </div>
      {below}
    </div>
  );
}

/**
 * Der Innenaufbau der Zeilen-Mitte — ebenfalls geteilt, damit Symbol und Titel
 * in beiden Bauarten gleich sitzen und gleich aussehen.
 *
 * 6972 (Aras): a fold-out card shows its title and nothing under it — there is
 * no prop for a second line. What the opened card does not say anyway stands at
 * the top of its content.
 */
function SectionRowContent({
  variant,
  leading,
  title,
  titleClass,
  summaryBeside = false,
}: {
  variant: SectionVariant;
  leading?: ReactNode;
  title: ReactNode;
  titleClass: string;
  /** `inline` mit `summary`: der Titel nimmt nur seine eigene Breite, den Rest bekommt der Stand. */
  summaryBeside?: boolean;
}) {
  return (
    <>
      {leading && (
        <div className={variant === "slim" ? "text-fg-muted shrink-0" : "shrink-0"}>{leading}</div>
      )}
      {/* Mit Stand daneben: der Titel steht auf seiner eigenen Breite (flex
          0 1 auto), der Stand bekommt nur den REST (flex-1, Basis 0) — zugeklappt
          weicht der Stand, nie der Titel (2840). Erst wenn für den Stand nichts
          mehr bleibt, kürzt der Titel selbst. Eine Gewichtung über
          `shrink-[1000]` reichte nicht: der Titel gab dabei Bruchteile eines
          Pixels ab, und schon das zeichnet „Ansicht einstell…" (2840n). */}
      <div className={summaryBeside ? "min-w-0" : "flex-1 min-w-0"}>
        {/* Reiner Text bekommt den Titel-Stil; fertig gebauter Inhalt bringt
            sein Aussehen selbst mit (dann ist `ariaLabel` Pflicht). */}
        {typeof title === "string" ? <div className={titleClass}>{title}</div> : title}
      </div>
    </>
  );
}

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
  const headId = useId();
  if (!visible) return null;

  const chevronClass =
    variant === "slim" || variant === "inline"
      ? `transition-all shrink-0 ${isOpen ? "rotate-180 text-accent" : "text-fg-muted"}`
      : `text-fg-muted transition-transform shrink-0 ${isOpen ? "rotate-180" : ""}`;

  const showInnerBorder = variant === "card";

  const titleClass = `${titleClassName ?? TITLE[variant]} ${TITLE_WRAP}`;

  return (
    <SectionRowShell
      variant={variant}
      className={className}
      headerStart={headerStart}
      headerEnd={headerEnd}
      rowState={variant === "card" ? cardRowState(isOpen) : undefined}
      middle={
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={contentId}
          aria-label={ariaLabel}
          // A label of its own replaces the head's content for a screen reader (7088).
          aria-describedby={ariaLabel ? headId : undefined}
          className={HEADER[variant]}
        >
          <span id={headId} className="contents">
          <SectionRowContent
            variant={variant}
            leading={leading}
            title={title}
            titleClass={titleClass}
            summaryBeside={!!summary && variant === "inline"}
          />
          {/* Stand als TEXT, nicht nur farbig (0.3) — zugeklappt sichtbar, was
              eingestellt ist. `aria-hidden` nicht: die Sprachausgabe liest ihn
              als Teil des Kopfes mit. */}
          {summary && variant === "inline" && (
            <span className="flex-1 min-w-0 text-xs text-fg-muted truncate text-end">{summary}</span>
          )}
          </span>
          <ChevronDown size={CHEVRON_SIZE[variant]} className={chevronClass} aria-hidden="true" />
        </button>
      }
      below={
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
      }
    />
  );
}

/**
 * `SectionRow` — die NICHT aufklappende Schwester der `CollapsibleSection`
 * (0.1.36). Fuer Listen, in denen nur MANCHE Zeilen etwas zum Aufklappen haben:
 * die uebrigen kommen aus derselben Quelle, damit Hoehe, Abstaende und
 * Innenaufbau nicht auseinanderlaufen. Ohne sie muesste eine solche Liste zwei
 * Bauarten mischen — schlechter als der Eigenbau, den der Baustein abloest.
 *
 * Der Unterschied ist genau einer: die Mitte ist KEIN Knopf und traegt keinen
 * Pfeil. Kein `isOpen`, kein `onToggle`, kein `aria-expanded`, keine Kinder.
 *
 * Bewusst NICHT als `collapsible={false}` an der `CollapsibleSection` gebaut:
 * ein Knopf, der nicht drueckbar ist, meldet sich der Sprachausgabe trotzdem
 * als Bedienelement, und `aria-expanded` an etwas, das sich nie oeffnet, ist
 * eine Falschaussage. Zwei Namen fuer zwei Dinge sind ehrlicher als ein Name
 * mit einem Schalter.
 *
 * Abgrenzung: eine Einstellungs-Zeile mit Bedienelement rechts bleibt
 * `SettingRow` (0.1.17).
 */
export function SectionRow({
  variant = "slim",
  title,
  leading,
  visible = true,
  className,
  titleClassName,
  headerStart,
  headerEnd,
}: SectionRowProps) {
  if (!visible) return null;

  const titleClass = `${titleClassName ?? TITLE[variant]} ${TITLE_WRAP}`;

  return (
    <SectionRowShell
      variant={variant}
      className={className}
      headerStart={headerStart}
      headerEnd={headerEnd}
      middle={
        /* Dieselbe Geometrie wie die Mitte des Aufklappers (HEADER_LAYOUT), nur
           ohne dessen Hover-Faerbung und Fokus-Ring — hier ist nichts zu
           druecken. Darum auch ein `div` und kein `button`. */
        <div className={HEADER_LAYOUT[variant]}>
          <SectionRowContent
            variant={variant}
            leading={leading}
            title={title}
            titleClass={titleClass}
          />
        </div>
      }
    />
  );
}
