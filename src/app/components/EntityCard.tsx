import { useId, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { cn } from "./ui/utils";
import { PALETTE_SOLID_CLASS, type PaletteTone } from "@/app/lib/palette-color";
import { inkFor, isFreeColor, toEventColor } from "@/app/lib/event-colors";

interface EntityCardBaseProps {
  /** Icon-Element (z.B. `<Newspaper size={22} />`). Wird in der Icon-Kachel angezeigt. */
  icon: ReactNode;
  /**
   * Farbe der Icon-Kachel — ein Ton der Icon-Palette (0.1.2). Ohne Ton bekommt
   * die Kachel eine neutrale `bg-surface-2`-Fläche.
   */
  tone?: PaletteTone;
  /** A free tile colour `#RRGGBB` (4319) — drawn instead of `tone` where valid,
   *  its lettering black or white by contrast. */
  color?: string;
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
  /** 4873 (0.1.120): what this card opens stands in the column to the right. */
  current?: boolean;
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
 * App-weite Karten-Optik für „eine Sache pro Zeile" — Icon-Kachel (optional in
 * einem Palette-Ton) links, Titel + Untertitel mittig, optionaler Stift rechts.
 * Pattern aus den Welt-Filter/Listen-Karten (Aufgabe 1382). Im Einsatz in
 * WorldScreen.tsx, KreisScreen.tsx und SpacesScreen.tsx; als App-weiter
 * Baustein für weitere Karten-Listen gedacht.
 *
 * Zwei nebeneinander liegende Knöpfe statt verschachtelter Buttons — das
 * äußere `<div>` trägt das Card-Aussehen, die beiden inneren `<button>`-
 * Bereiche teilen den Touch-Bereich. Hauptklick öffnet den Inhalt; der Stift
 * öffnet den Editor und stoppt das Event nicht extra, weil er aus dem
 * Hauptbereich räumlich getrennt sitzt.
 */
export default function EntityCard({
  icon,
  tone,
  color,
  title,
  subtitle,
  onClick,
  ariaLabel,
  onEdit,
  editAriaLabel,
  className,
  current = false,
}: EntityCardProps) {
  const subtitleId = useId();
  // Karten-Chrome aus den Rollen. Die Icon-Kachel trägt einen voll-deckenden
  // Palette-Ton mit weißer Aufschrift (die dokumentierte Paarung, 0.1.2) —
  // dasselbe Bild wie `SectionTile` (0.1.11); ohne Ton eine neutrale Fläche.
  const free = isFreeColor(color) ? toEventColor(color) : undefined;
  const tileBg = free
    ? (inkFor(free) === "#FFFFFF" ? "text-white" : "text-black")
    : tone
      ? `${PALETTE_SOLID_CLASS[tone]} text-white`
      : "bg-surface-2 text-fg-muted";

  return (
    <div
      className={cn(
        "flex items-stretch border rounded-2xl overflow-hidden",
        current ? "bg-surface-2 border-accent" : "bg-surface border-line",
        "focus-within:ring-2 focus-within:ring-accent transition-colors",
        className,
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel ?? title}
        aria-describedby={subtitle ? subtitleId : undefined}
        aria-current={current ? "true" : undefined}
        className={cn(
          "flex-1 min-w-0 flex items-center gap-3 p-3 text-start",
          "hover:bg-fg/5 focus:outline-none",
          "min-h-[64px]",
        )}
      >
        <div
          className={cn(
            "shrink-0 w-12 h-12 rounded-xl flex items-center justify-center shadow-md shadow-fg/20",
            tileBg,
          )}
          style={free ? { backgroundColor: free } : undefined}
          aria-hidden="true"
        >
          {icon}
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-fg truncate">{title}</div>
          {subtitle && (
            <div id={subtitleId} className="text-xs text-fg-muted truncate mt-0.5">{subtitle}</div>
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
