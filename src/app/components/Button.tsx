import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./ui/utils";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "warn" | "soft";
export type ButtonSize = "sm" | "md" | "lg" | "icon" | "icon-lg";

/** Bedeutungs-Ton der weichen Variante (0.1.7). Nur bei `variant="soft"`. */
export type ButtonTone = "accent" | "warning" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /**
   * Ton der weichen Variante. Wirkt NUR bei `variant="soft"` — die anderen
   * Varianten tragen ihre Rolle schon im Namen und ignorieren ihn (0.1.7).
   */
  tone?: ButtonTone;
  size?: ButtonSize;
  /** Volle Breite (`w-full`). */
  block?: boolean;
}

// Task 434c: colour roles instead of hard Tailwind pairs. "primary"/"warn"/
// "danger" paint the whole surface in their role (accent/warning/danger) with
// the matching -fg text; the auto-contrast of the foundation keeps the text
// readable. Hover/active via `brightness` (one step lighter/darker) — works in
// both themes because the role already clamps its lightness against the ground.
// "ghost" only tints the foreground.
//
// "secondary" sits on the neutral surface-2, whose fill is no boundary on any
// ground (0.1.7) — its edge is the `border-line-strong` border. The width comes
// from the base string, so every variant keeps the same box. No `brightness`
// here: the filter would hit the border, the tightest value on the button, and
// in the light theme lighten it toward its ground. The edge itself is the
// feedback and only ever gets stronger (hover fg-muted, pressed fg).
const VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-fg hover:brightness-110 active:brightness-95 focus-visible:ring-accent",
  secondary:
    "bg-surface-2 text-fg border-line-strong hover:border-fg-muted active:border-fg disabled:hover:border-line-strong focus-visible:ring-fg-muted",
  danger:
    "bg-danger text-danger-fg hover:brightness-110 active:brightness-95 focus-visible:ring-danger",
  ghost:
    "bg-transparent text-fg-muted hover:bg-fg/10 hover:text-fg active:bg-fg/15 disabled:hover:bg-transparent focus-visible:ring-accent",
  warn:
    "bg-warning text-warning-fg hover:brightness-110 active:brightness-95 focus-visible:ring-warning",
  // Die weiche Stufe fuellt der Ton (siehe SOFT_TONE) — hier steht nur, was
  // allen Toenen gemeinsam ist.
  soft: "",
};

// Weiche Variante (0.1.7): dieselbe Bedeutung wie die volle Rolle, nur leiser.
// Flaeche `bg-<rolle>-soft`, Schrift und Fokus-Ring in der Rolle — das
// NoticeBox-Muster aus 0.1.2, dessen Helligkeiten genau dafuer gemessen sind.
//
// Kein `brightness` beim Ueberfahren wie bei den vollen Varianten: der Filter
// wuerde auch die SCHRIFT aufhellen, und deren Wert ist der knappste, der auf
// der Toenung noch WCAG-AA haelt (0.1.2). Stattdessen wird nur die Flaeche
// kraeftiger — die Schrift bleibt unangetastet.
const SOFT_TONE: Record<ButtonTone, string> = {
  accent: "bg-accent-soft text-accent hover:bg-accent/25 active:bg-accent/30 focus-visible:ring-accent",
  warning: "bg-warning-soft text-warning hover:bg-warning/25 active:bg-warning/30 focus-visible:ring-warning",
  danger: "bg-danger-soft text-danger hover:bg-danger/25 active:bg-danger/30 focus-visible:ring-danger",
};

// Nur das AUSSEHEN je Groesse — Polsterung, Rundung, Schriftgrad. Die
// Untergrenze des Tap-Ziels steht bewusst NICHT hier, sondern in TAP_ZIEL:
// sie muss nach dem `className` der Aufrufstelle stehen, sonst laesst sie sich
// von dort unterschreiten.
const SIZE: Record<ButtonSize, string> = {
  // `py-1` only shows once the label wraps (one line stays below the 44 floor
  // of TAP_ZIEL): two or three lines keep a little room above and below.
  sm: "px-3 py-1 text-sm rounded-lg gap-1.5",
  md: "px-4 py-2.5 text-sm rounded-xl gap-2",
  lg: "px-5 py-3 text-base rounded-xl gap-2",
  icon: "w-11 h-11 rounded-full",
  // 56 px statt 44: fuer Leisten, die man im Gehen und ohne Hinsehen trifft —
  // heute die Anruf-Leiste (0.1.27). 44 waere dort ein Rueckschritt. Wer 56
  // braucht, nimmt diese Groesse, statt sich `p-4 rounded-full` selbst zu malen.
  "icon-lg": "w-14 h-14 rounded-full",
};

/**
 * Das EAA-Tap-Ziel (R5) je Groesse — die Untergrenze, die der Baustein SELBST
 * haelt.
 *
 * Vorher stand hier nur `min-h-[44px]`, also die Hoehe. Die BREITE ergab sich
 * aus Polsterung plus Inhalt, und um ein 16-px-Symbol herum sind `px-3` genau
 * 40 px — die Zusage „44 x 44 in allen Groessen" (0.1.7) hielt der Knopf also
 * nicht. Gefunden am Oeffnen-Knopf der Bibliothek (40 x 44).
 *
 * Warum das im Baustein steht und nicht an den Fundstellen: `size="sm"` allein
 * steht an ueber hundert Stellen. Eine Regel, an die sich jede davon und jede
 * kuenftige erinnern muss, ist ein Schalter — und ein Schalter ist kein Schutz
 * (S12). Hier kann die Zusage gar nicht erst gerissen werden.
 *
 * Und darum steht das Ganze ZULETZT in `cn`, nach dem `className` der
 * Aufrufstelle: `cn` ist tailwind-merge, dort gewinnt je Eigenschaft der
 * LETZTE Treffer. Ein `min-h-0` oder `w-7` von aussen kann die Untergrenze
 * damit nicht mehr aushebeln (`min-width` schlaegt `width`, so will es CSS).
 * Stuende es weiter oben, waere es nur ein Vorschlag.
 */
const TAP_ZIEL: Record<ButtonSize, string> = {
  sm: "min-w-[44px] min-h-[44px]",
  md: "min-w-[44px] min-h-[44px]",
  lg: "min-w-[48px] min-h-[48px]",
  icon: "min-w-[44px] min-h-[44px]",
  "icon-lg": "min-w-[56px] min-h-[56px]",
};

/**
 * Das Aussehen des Knopfs als Klassen — für einen LINK, der aussehen muss wie
 * ein Knopf (3312o, card 0.1.102: „App öffnen" auf der öffentlichen Haus-Seite
 * führt zu einer anderen Adresse, ist also ein `<a>`, kein `<button>`). Dieselbe
 * Quelle wie der Knopf selbst, damit kein zweiter Klassen-String von ihm
 * wegläuft; der Tap-Ziel-Riegel steht auch hier zuletzt.
 */
export function buttonClasses({
  variant = "primary", tone = "accent", size = "md", block, className,
}: Pick<ButtonProps, "variant" | "tone" | "size" | "block" | "className">): string {
  return cn(
    "inline-flex items-center justify-center shrink-0 max-w-full",
    // 5900: the label WRAPS when the button is squeezed below it, it never runs
    // past the button's edges. `min-w-[44px]` (TAP_ZIEL) replaces the automatic
    // content minimum of a flex or grid item, so a `flex-1` button in a shared
    // row shrinks below its label; with `whitespace-nowrap` the label then
    // overflowed both edges („…eder in Betrieb nehm…", 5356ce). Wherever the
    // label fits it stays one line — wrapping only happens where the old one
    // overflowed. `wrap-anywhere` (overflow-wrap: anywhere) also breaks one
    // word longer than the box (German compounds); `break-words` does not, it
    // keeps the word's width as the text's flex minimum (measured at 390 px).
    // A call site passing `whitespace-nowrap` brings the fault back — the
    // guard scripts/check-button-wrap.mjs refuses it.
    "font-semibold whitespace-normal wrap-anywhere text-center",
    "border border-transparent",
    "transition-colors",
    "focus-visible:outline-none focus-visible:ring-2",
    "disabled:cursor-not-allowed disabled:opacity-50",
    SIZE[size],
    VARIANT[variant],
    variant === "soft" && SOFT_TONE[tone],
    block && "w-full",
    className,
    // ZULETZT, mit Absicht: siehe TAP_ZIEL. Nach dem `className` der
    // Aufrufstelle — nur so ist die 44 eine Untergrenze und keine Bitte.
    TAP_ZIEL[size],
  );
}

/**
 * Aregoland-Standard-Knopf. Aufgabe 1343a: eine Komponente fuer Primary
 * (blau), Sekundaer (grau), Gefahr (rot), Ghost (transparent), Warn
 * (amber, Aufgabe 1356 — FSK-Banner, Hinweise) und Soft (weiche Toenung in
 * einem Bedeutungs-Ton). Touch-Ziel mindestens 44 x 44 in jeder Groesse (EAA)
 * — abgesichert im Baustein selbst, siehe TAP_ZIEL.
 * `size="icon"` liefert einen runden 44×44-Icon-Knopf (Back, Plus, Search,
 * Close), `size="icon-lg"` den runden 56×56 fuer die Anruf-Leiste (0.1.27).
 * Ein Knopf, der NUR ein Symbol traegt, nimmt `icon` — nicht `sm`/`md` mit
 * einem Symbol darin. Die 44 haelt zwar auch dort (TAP_ZIEL), aber die runde
 * Form ist die richtige.
 *
 * Drei Lautstaerken fuer dieselbe Bedeutung (0.1.7): VOLL (`primary`/`warn`/
 * `danger`) fuer die eine Haupt-Aktion, WEICH (`soft` + `tone`) fuer dieselbe
 * Bedeutung als Neben-Aktion, LEISE (`ghost`/`secondary`) ohne Bedeutungs-Farbe.
 *
 * Was es bewusst NICHT gibt: den durchsichtigen Knopf, der erst beim
 * Ueberfahren toent (`text-danger` + `hover:bg-danger-soft`). Auf dem Handy
 * gibt es kein Ueberfahren — dort bliebe er fuer immer nackte farbige Schrift
 * ohne erkennbare Flaeche. `soft` traegt seine Toenung von Anfang an.
 *
 * Eigenbau statt shadcn-`Button`: die App malt mit den eigenen Farb-Rollen
 * (`bg-accent`, Aufgabe 434c), nicht mit shadcn-Tokens (`bg-primary`). `cva`
 * und der `Slot`-Wrapper bringen mehr Abhaengigkeiten als wir brauchen.
 */
const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", tone = "accent", size = "md", block, className, type, children, ...rest },
  ref,
) {
  const classes = buttonClasses({ variant, tone, size, block, className });
  return (
    <button ref={ref} type={type ?? "button"} className={classes} {...rest}>
      {children}
    </button>
  );
});

export default Button;
