import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./ui/utils";

interface ListRowProps {
  /** Vollstaendiger Icon-Slot inkl. farbigem Hintergrund-Badge (z.B. `<div className="bg-accent-soft p-2 rounded-lg text-accent"><Bell size={20}/></div>`). */
  icon?: ReactNode;
  label: ReactNode;
  /** Zusatztext unterhalb des Labels (z.B. Warn-Hinweis). */
  sublabel?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  /** Aria-Label fuer den Knopf. Wenn weggelassen, dient `label` als Screenreader-Text. */
  ariaLabel?: string;
  /** Inhalt rechts (default: ChevronRight). `null` versteckt den Slot komplett. */
  right?: ReactNode;
  /** Wenn true (Default): Border-Bottom mit `last:border-0` — passt fuer Stacks in `SettingsCard padding="none"`. */
  divider?: boolean;
  className?: string;
  /**
   * 4873 (0.1.120): this row's page stands open in the column to the right —
   * `bg-surface-2` + `aria-current="true"`. Only the column frame sets it.
   */
  current?: boolean;
}

/**
 * Aregoland-Listen-Zeile. Aufgabe 1356: das Eigenbau-Pattern
 * `w-full flex items-center justify-between p-4 hover:bg-surface` ist in
 * SettingsScreen 22× und in FamilyTab 6× kopiert — zu hoch fuer Drift-Schutz.
 * Touch-Ziel >= 44 px ist durch `p-4` (16 px Padding pro Seite) ohnehin
 * sichergestellt; die Komponente normiert Border, Hover-Farbton, Fokus-Ring.
 */
export default function ListRow({
  icon,
  label,
  sublabel,
  onClick,
  disabled,
  ariaLabel,
  right,
  divider = true,
  className,
  current = false,
}: ListRowProps) {
  // The label replaces everything inside the button for a screen reader: what
  // else the row says is named here (7088).
  const id = useId();
  const described = ariaLabel ? [sublabel && `${id}-sub`, right && `${id}-right`].filter(Boolean).join(" ") : "";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-describedby={described || undefined}
      aria-current={current ? "true" : undefined}
      className={cn(
        "w-full flex items-center justify-between p-4 text-start",
        "transition-colors hover:bg-surface disabled:opacity-60 disabled:cursor-not-allowed",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:-outline-offset-2",
        divider && "border-b border-line last:border-0",
        // 5303h (P147): the pointer stays on the row it just opened — its hover
        // (the card's own white) must not take the shade away.
        current && "bg-surface-2 hover:bg-surface-2",
        className,
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        {icon && <div className="shrink-0">{icon}</div>}
        <div className="min-w-0">
          <span className="font-medium block truncate">{label}</span>
          {sublabel && <span id={`${id}-sub`} className="block text-xs text-fg-muted mt-0.5">{sublabel}</span>}
        </div>
      </div>
      {right !== null && (
        <div id={`${id}-right`} className="shrink-0 ms-2">
          {right ?? <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />}
        </div>
      )}
    </button>
  );
}
