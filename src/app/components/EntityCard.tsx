import type { ReactNode } from "react";
import { Pencil } from "lucide-react";
import { cn } from "./ui/utils";

interface EntityCardBaseProps {
  /** Icon-Element (z.B. `<Newspaper size={22} />`). Wird im Gradient-Tile angezeigt. */
  icon: ReactNode;
  /**
   * Tailwind-Gradient-Klassen-Paar (z.B. `"from-emerald-500 to-teal-500"`).
   * Wenn nicht gesetzt, bekommt das Icon-Tile einen neutralen `bg-gray-700`-Hintergrund.
   */
  gradient?: string;
  /** Hauptzeile. */
  title: string;
  /** Optional kleine Zusatz-Zeile unter dem Titel. */
  subtitle?: string;
  /** Klick auf die ganze Karte (z.B. Inhalt öffnen). */
  onClick?: () => void;
  /** Aria-Label für den Karten-Klick. Wenn weggelassen, dient `title` als Screenreader-Text. */
  ariaLabel?: string;
  /** Optional eigene Klassen am äußeren Container. */
  className?: string;
}

/**
 * Die Bearbeiten-Aktion (rechter Stift-Knopf) kommt nur als Paar: Wenn `onEdit`
 * gesetzt ist, ist `editAriaLabel` Pflicht. So bleibt der Screenreader-Text
 * (deutscher UI-String) immer beim Aufrufer in den i18n-Strings — die Karte
 * trägt keinen fest eingebauten UI-Text.
 */
type EntityCardEditProps =
  | {
      /**
       * Bearbeiten-Aktion — sitzt rechts in der Karte als zweiter Tap-Target
       * (Stift-Icon, 44 × 44).
       */
      onEdit: () => void;
      /** Aria-Label für den Stift-Knopf (i18n-String beim Aufrufer). */
      editAriaLabel: string;
    }
  | { onEdit?: undefined; editAriaLabel?: undefined };

type EntityCardProps = EntityCardBaseProps & EntityCardEditProps;

/**
 * App-weite Karten-Optik für „eine Sache pro Zeile" — Icon-Tile (optional mit
 * Gradient) links, Titel + Untertitel mittig, optionaler Stift-Knopf rechts.
 * Pattern aus den Welt-Filter/Listen-Karten (Aufgabe 1382). Aktuell nur in
 * WorldScreen.tsx im Einsatz; als App-weiter Baustein für weitere Karten-Listen
 * gedacht.
 *
 * Zwei nebeneinander liegende Knöpfe statt verschachtelter Buttons — das
 * äußere `<div>` trägt das Card-Aussehen, die beiden inneren `<button>`-
 * Bereiche teilen den Touch-Bereich. Hauptklick öffnet den Inhalt; der Stift
 * öffnet den Editor und stoppt das Event nicht extra, weil er aus dem
 * Hauptbereich räumlich getrennt sitzt.
 */
export default function EntityCard({
  icon,
  gradient,
  title,
  subtitle,
  onClick,
  ariaLabel,
  onEdit,
  editAriaLabel,
  className,
}: EntityCardProps) {
  // Aufgabe 434c: Karten-Chrome auf Farb-Rollen. Das Gradient-Tile bleibt ein
  // freier Aufrufer-Prop (dekorativ); ohne Gradient ein neutrales Rollen-Tile.
  const tileBg = gradient
    ? `bg-gradient-to-br ${gradient} text-white`
    : "bg-surface-2 text-fg-muted";

  return (
    <div
      className={cn(
        "flex items-stretch bg-surface border border-line rounded-2xl overflow-hidden",
        "focus-within:ring-2 focus-within:ring-accent transition-colors",
        className,
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel ?? title}
        className={cn(
          "flex-1 min-w-0 flex items-center gap-3 p-3 text-start",
          "hover:bg-fg/5 focus:outline-none",
          "min-h-[64px]",
        )}
      >
        <div
          className={cn(
            "shrink-0 w-12 h-12 rounded-xl flex items-center justify-center shadow-md shadow-black/20",
            tileBg,
          )}
          aria-hidden="true"
        >
          {icon}
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-fg truncate">{title}</div>
          {subtitle && (
            <div className="text-xs text-fg-muted truncate mt-0.5">{subtitle}</div>
          )}
        </div>
      </button>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={editAriaLabel}
          className={cn(
            "shrink-0 w-11 h-auto self-stretch flex items-center justify-center",
            "border-s border-line text-fg-muted",
            "hover:bg-fg/5 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset",
            "min-h-[44px]",
          )}
        >
          <Pencil size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
