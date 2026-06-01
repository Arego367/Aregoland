import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./ui/utils";

interface ListRowProps {
  /** Vollstaendiger Icon-Slot inkl. farbigem Hintergrund-Badge (z.B. `<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Bell size={20}/></div>`). */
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
}

/**
 * Aregoland-Listen-Zeile. Aufgabe 1356: das Eigenbau-Pattern
 * `w-full flex items-center justify-between p-4 hover:bg-gray-800` ist in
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
}: ListRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        "w-full flex items-center justify-between p-4 text-start",
        "transition-colors hover:bg-gray-800 disabled:opacity-60 disabled:cursor-not-allowed",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:-outline-offset-2",
        divider && "border-b border-gray-700/50 last:border-0",
        className,
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        {icon && <div className="shrink-0">{icon}</div>}
        <div className="min-w-0">
          <span className="font-medium block truncate">{label}</span>
          {sublabel && <span className="block text-xs text-gray-500 mt-0.5">{sublabel}</span>}
        </div>
      </div>
      {right !== null && (
        <div className="shrink-0 ms-2">
          {right ?? <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />}
        </div>
      )}
    </button>
  );
}
