import { useTranslation } from "@/i18n/react";
import {
  Bold,
  Heading,
  Italic,
  List,
  ListOrdered,
  type LucideIcon,
  Quote,
  Table,
  Type,
} from "lucide-react";
import Button from "./Button";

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
  | "table";

/** Fester Glyph + Name je Bedeutung (0.1.25) — Aufrufer erfinden keine eigenen. */
const TOOLS: { id: FormatToolId; icon: LucideIcon; labelKey: string }[] = [
  { id: "bold", icon: Bold, labelKey: "format.bold" },
  { id: "italic", icon: Italic, labelKey: "format.italic" },
  { id: "heading", icon: Heading, labelKey: "format.heading" },
  { id: "list", icon: List, labelKey: "format.list" },
  { id: "orderedList", icon: ListOrdered, labelKey: "format.orderedList" },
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
  className?: string;
}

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
  className,
}: FormatToolbarProps) {
  const { t } = useTranslation();
  const shown = tools ? TOOLS.filter((tool) => tools.includes(tool.id)) : TOOLS;

  return (
    <div className={className}>
      <div className="flex justify-end">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onToggle(!open)}
          aria-pressed={open}
          // Der Name enthält den sichtbaren Text „Formatierung" (Label-in-Name).
          aria-label={open ? t("format.hide") : t("format.show")}
          className={open ? "bg-accent-soft text-accent" : undefined}
        >
          <Type size={18} aria-hidden="true" />
          <span>{t("format.label")}</span>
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
          {hint && <p className="mt-1.5 text-xs text-fg-muted leading-snug">{hint}</p>}
        </>
      )}
    </div>
  );
}
