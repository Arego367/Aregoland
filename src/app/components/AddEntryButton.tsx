import { forwardRef, useId, type ButtonHTMLAttributes } from "react";
import { Plus, type LucideIcon } from "lucide-react";
import { cn } from "./ui/utils";

export type AddEntryButtonSize = "sm" | "md";
export type AddEntryButtonForm = "row" | "drop" | "card";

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
  /**
   * `row` (Default) ist die Zeile: Symbol und Aufschrift nebeneinander.
   * `drop` ist die hohe Ablege-Fläche für einen Datei-Wurf — dieselbe
   * gestrichelte Karte, nur gestapelt, mit großem Symbol und Platz zum
   * Fallenlassen. `size` wirkt dort nicht.
   * `card` ist die Anlege-Karte in einer Liste aus Karten: so hoch wie eine
   * geschlossene Listen-Karte, gestrichelter Kreis mit „+" an der Stelle des
   * Bildes, Aufschrift als Name, `hint` als leise zweite Zeile (3110).
   * `size` wirkt dort nicht.
   */
  form?: AddEntryButtonForm;
  /** Zweite, leisere Zeile unter der Aufschrift. Nur bei `form="drop"` und `form="card"`. */
  hint?: string;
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

// Die Ablege-Fläche: gestapelt, hoch genug zum Zielen mit der Maus, Symbol in
// Wurf-Größe. Zweiter Rand-Strich (`border-2`), weil eine gestrichelte Linie
// über diese Fläche sonst kaum noch zu sehen ist.
const DROP = "flex-col min-h-[44px] px-6 py-10 text-sm rounded-2xl gap-2 border-2";
const DROP_ICON = 32;

// Die Anlege-Karte (3110, Aras: „genau so gleich groß wie die anderen
// Gruppen"): dieselbe Höhe und Rundung wie eine geschlossene Listen-Karte,
// linksbündig. Der Kreis sitzt dort, wo bei der Karte darüber das Bild sitzt.
const CARD = "justify-start text-start min-h-[60px] px-3 py-3 rounded-2xl gap-3";
const CARD_CIRCLE = "w-9 h-9 shrink-0 rounded-full border border-dashed border-accent flex items-center justify-center";
const CARD_ICON = 18;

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
 *
 * `form="drop"` ist dieselbe Karte als Ablege-Fläche (ICS-Einfuhr): gestapelt,
 * großes Symbol, optionale zweite Zeile. Den Zustand „Datei schwebt darüber"
 * setzt der Aufrufer per `className` — das weiß nur er.
 *
 * `form="card"` steht UNTER den Karten, die es ergänzt, nie darüber.
 */
const AddEntryButton = forwardRef<HTMLButtonElement, AddEntryButtonProps>(
  function AddEntryButton(
    {
      label,
      icon: Icon = Plus,
      size = "md",
      form = "row",
      hint,
      block = true,
      ariaLabel,
      className,
      type,
      ...rest
    },
    ref,
  ) {
    const drop = form === "drop";
    const hintId = useId();
    if (form === "card") {
      return (
        <button
          ref={ref}
          type={type ?? "button"}
          aria-label={ariaLabel ?? label}
          aria-describedby={hint ? hintId : undefined}
          className={cn(
            "flex items-center",
            "border border-dashed border-line",
            "hover:bg-accent-soft transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
            "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
            CARD,
            block && "w-full",
            className,
          )}
          {...rest}
        >
          <span className={cn(CARD_CIRCLE, "text-accent")} aria-hidden="true">
            <Icon size={CARD_ICON} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block font-medium text-accent truncate">{label}</span>
            {hint && <span id={hintId} className="block text-xs text-fg-muted">{hint}</span>}
          </span>
        </button>
      );
    }
    return (
      <button
        ref={ref}
        type={type ?? "button"}
        aria-label={ariaLabel ?? label}
        aria-describedby={drop && hint ? hintId : undefined}
        className={cn(
          "flex items-center justify-center min-w-0 max-w-full text-center",
          "border border-dashed border-line font-semibold text-accent",
          "hover:bg-accent-soft transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
          drop ? DROP : SIZE[size],
          block && "w-full",
          className,
        )}
        {...rest}
      >
        <Icon size={drop ? DROP_ICON : ICON_SIZE[size]} className="shrink-0" aria-hidden="true" /> {label}
        {drop && hint && <span id={hintId} className="text-xs font-normal text-fg-muted">{hint}</span>}
      </button>
    );
  },
);

export default AddEntryButton;
