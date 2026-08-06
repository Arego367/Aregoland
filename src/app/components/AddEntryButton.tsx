import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Plus, type LucideIcon } from "lucide-react";
import { cn } from "./ui/utils";

export type AddEntryButtonSize = "sm" | "md";

interface AddEntryButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  /** Sichtbare Aufschrift hinter dem „+" — das Neu-Label des Bereichs. */
  label: string;
  /** Abweichendes Symbol statt `Plus` (z.B. `UserPlus` beim Teilen). */
  icon?: LucideIcon;
  /**
   * `md` (Default) ist das Muster aus 0.4. `sm` ist dieselbe Form eine Stufe
   * kleiner — für dichte Formular-Zeilen und Knöpfe, die zu mehreren
   * nebeneinander stehen. Beide halten das 44-px-Tap-Ziel (EAA).
   */
  size?: AddEntryButtonSize;
  /** Volle Breite. Default an; aus, wenn mehrere nebeneinander stehen. */
  block?: boolean;
  /**
   * Screenreader-Name, wenn das sichtbare Label allein nicht eindeutig ist
   * (mehrere gleich beschriftete Knöpfe auf einer Seite). Default: `label`.
   */
  ariaLabel?: string;
}

// Zwei Größen, beide mit 44-px-Tap-Ziel — wie beim Standard-Knopf (0.1.7) und
// beim Auswahl-Feld (0.1.32) stehen die Maße zentral. EIN Satz Maße hätte
// dieselbe Falle wie beim Umschalter (0.1.35): wo er nicht passt, baut die
// Seite wieder selbst.
const SIZE: Record<AddEntryButtonSize, string> = {
  sm: "min-h-[44px] px-3 py-2 text-xs rounded-xl gap-1.5",
  md: "min-h-[44px] px-4 py-3 text-sm rounded-2xl gap-2",
};

const ICON_SIZE: Record<AddEntryButtonSize, number> = { sm: 14, md: 18 };

/**
 * Der gestrichelte „+ hinzufügen"-Knopf — das Anlege-Muster (0.4) als Baustein.
 * Steht dauerhaft sichtbar unter dem Bereich, den er füllt, und öffnet direkt
 * die Erstellungs-Maske; der Stift daneben heißt überall „Bearbeiten" und legt
 * nie etwas an.
 *
 * Ein Look app-weit: gestrichelte Karte, akzentfarbenes „+ {label}", volle
 * Breite. Er ist keine Variante des Standard-Knopfs (0.1.7) — dort ist farbige
 * Schrift ohne Fläche verboten, hier trägt die gestrichelte Umrandung die
 * Fläche sichtbar.
 *
 * Beim Überfahren tönt die Fläche weich im Akzent (`hover:bg-accent-soft`) —
 * dasselbe gemessene Paar wie die weiche Knopf-Stufe und die Hinweisbox
 * (0.1.2). Die Vorlage in `DayView` setzte stattdessen `hover:text-accent` und
 * `hover:border-line` auf sich selbst und `hover:bg-surface` auf eine Fläche,
 * die schon `bg-surface` war — drei Klassen, die zusammen gar keine
 * Rückmeldung gaben (0.1.7).
 */
const AddEntryButton = forwardRef<HTMLButtonElement, AddEntryButtonProps>(
  function AddEntryButton(
    { label, icon: Icon = Plus, size = "md", block = true, ariaLabel, className, type, ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type ?? "button"}
        aria-label={ariaLabel ?? label}
        className={cn(
          "flex items-center justify-center",
          "border border-dashed border-line font-semibold text-accent",
          "hover:bg-accent-soft transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
          SIZE[size],
          block && "w-full",
          className,
        )}
        {...rest}
      >
        <Icon size={ICON_SIZE[size]} aria-hidden="true" /> {label}
      </button>
    );
  },
);

export default AddEntryButton;
