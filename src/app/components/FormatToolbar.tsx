import { useTranslation } from "@/i18n/react";
import {
  Bold,
  Heading,
  Info,
  Italic,
  List,
  ListOrdered,
  type LucideIcon,
  Quote,
  Table,
  Type,
} from "lucide-react";
import { useId, type ReactNode } from "react";
import Button from "./Button";
import { BOX_TONES, type BoxTone } from "@/app/lib/text-format";

// 0 App Module.md 0.1.25: Die EINE Formatier-Leiste für Schreibfelder. Standard
// ist VERSTECKT — ein Schreibfeld zeigt zunächst keine Werkzeuge, einfaches
// Schreiben bleibt die Voreinstellung; ein kleiner Schalter holt die Leiste
// hervor. Kein Screen baut sich eine eigene Werkzeugleiste. Aussehen kommt
// ausschließlich aus den Theme-Rollen (0.1.2) — keine harten Farben/px.

export type FormatToolId =
  | "bold"
  | "italic"
  | "heading"
  | "list"
  | "orderedList"
  | "quote"
  | "table"
  | "callout";

/** Fester Glyph + Name je Bedeutung (0.1.25) — Aufrufer erfinden keine eigenen. */
const TOOLS: { id: FormatToolId; icon: LucideIcon; labelKey: string }[] = [
  { id: "bold", icon: Bold, labelKey: "format.bold" },
  { id: "italic", icon: Italic, labelKey: "format.italic" },
  { id: "heading", icon: Heading, labelKey: "format.heading" },
  { id: "list", icon: List, labelKey: "format.list" },
  { id: "orderedList", icon: ListOrdered, labelKey: "format.orderedList" },
  // 3400da: the hint box — offered only where the caller asks for it (house page).
  { id: "callout", icon: Info, labelKey: "format.callout" },
  { id: "quote", icon: Quote, labelKey: "format.quote" },
  { id: "table", icon: Table, labelKey: "format.table" },
];

interface FormatToolbarProps {
  /** Leiste sichtbar. Standard im Aufrufer: false (versteckt). */
  open: boolean;
  onToggle: (next: boolean) => void;
  /** Nutzer hat ein Werkzeug gewählt. */
  onApply: (tool: FormatToolId) => void;
  /** Welche Werkzeuge angeboten werden. Vorgabe: alle. */
  tools?: FormatToolId[];
  /** Kleine Erklärzeile unter der Leiste (kommt als i18n-String vom Aufrufer). */
  hint?: string;
  /** 3400da: what stands at the start of the switch's row — e.g. the field's label. */
  leading?: ReactNode;
  /**
   * 3400da: the colour of the hint box the cursor stands in; `null`/absent =
   * not in a box, no colour row. With it the bar shows „Farbe des Kastens".
   */
  boxTone?: BoxTone | null;
  onBoxTone?: (tone: BoxTone) => void;
  className?: string;
}

/** The four box tones on the NoticeBox roles, for the colour row (0.1.25). */
const BOX_SWATCH: Record<BoxTone, string> = {
  gelb: "bg-warning-soft border-warning/30 text-warning",
  rot: "bg-danger-soft border-danger/30 text-danger",
  grau: "bg-surface-2 border-line text-fg-muted",
  haus: "bg-accent-soft border-accent/30 text-accent",
};

/**
 * Formatier-Leiste — Schalter (immer sichtbar) + Werkzeug-Leiste (nur wenn
 * eingeschaltet). „An" trägt die weiche Akzent-Tönung wie die aktive Pille
 * (0.1.15). Touch-Ziele 44 × 44 über den {@link Button}-Baustein.
 */
export default function FormatToolbar({
  open,
  onToggle,
  onApply,
  tools,
  hint,
  leading,
  boxTone,
  onBoxTone,
  className,
}: FormatToolbarProps) {
  const { t } = useTranslation();
  const toneLabelId = useId();
  // `callout` only where the caller names it — today only the house page (0.1.25).
  const shown = tools ? TOOLS.filter((tool) => tools.includes(tool.id)) : TOOLS.filter((tool) => tool.id !== "callout");

  return (
    <div className={className}>
      <div className={leading ? "flex items-center justify-between gap-2" : "flex justify-end"}>
        {leading}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onToggle(!open)}
          aria-pressed={open}
          className={open ? "bg-accent-soft text-accent" : undefined}
        >
          {/* Der Name enthält den sichtbaren Text „Formatierung" (Label-in-Name).
              Content, not aria-label: Android drops an attribute name on a
              toggle button (3636). */}
          <span className="sr-only">{open ? t("format.hide") : t("format.show")}</span>
          <Type size={18} aria-hidden="true" />
          <span aria-hidden="true">{t("format.label")}</span>
        </Button>
      </div>

      {open && (
        <>
          <div
            role="group"
            aria-label={t("format.groupAria")}
            className="mt-1.5 flex flex-wrap gap-0.5 p-1 rounded-xl bg-surface border border-line"
          >
            {shown.map((tool) => {
              const Icon = tool.icon;
              return (
                <Button
                  key={tool.id}
                  variant="ghost"
                  size="icon"
                  onClick={() => onApply(tool.id)}
                  aria-label={t(tool.labelKey)}
                >
                  <Icon size={18} aria-hidden="true" />
                </Button>
              );
            })}
          </div>
          {boxTone && onBoxTone && (
            <div className="mt-1.5">
              <p id={toneLabelId} className="text-xs text-fg-muted mb-1">{t("format.boxColor")}</p>
              <div role="radiogroup" aria-labelledby={toneLabelId} className="flex flex-wrap gap-2">
                {BOX_TONES.map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    role="radio"
                    aria-checked={boxTone === tone}
                    onClick={() => onBoxTone(tone)}
                    className={`min-h-11 min-w-11 px-3 rounded-lg border text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${BOX_SWATCH[tone]} ${boxTone === tone ? "ring-2 ring-fg" : ""}`}
                  >
                    {t(`format.boxTone_${tone}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {hint && <p className="mt-1.5 text-xs text-fg-muted leading-snug">{hint}</p>}
        </>
      )}
    </div>
  );
}
