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

// Aufgabe 434c: Farb-Rollen statt harter Tailwind-Paare. „primary"/„warn"/
// „danger" malen vollflächig in der jeweiligen Funktions-Rolle (Akzent/Warnung/
// Gefahr) mit der passenden -fg-Schrift; der Auto-Kontrast aus dem Fundament
// hält die Schrift lesbar. Hover/Aktiv über `brightness` (eine Stufe heller/
// dunkler) — funktioniert über beide Themes, weil die Rolle ihre Helligkeit
// schon gegen den Grund klemmt. „secondary" sitzt auf der neutralen Fläche,
// „ghost" tönt nur den Vordergrund an.
const VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-fg hover:brightness-110 active:brightness-95 focus-visible:ring-accent",
  secondary:
    "bg-surface-2 text-fg hover:brightness-110 active:brightness-90 focus-visible:ring-fg-muted",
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

const SIZE: Record<ButtonSize, string> = {
  sm: "min-h-[44px] px-3 text-sm rounded-lg gap-1.5",
  md: "min-h-[44px] px-4 py-2.5 text-sm rounded-xl gap-2",
  lg: "min-h-[48px] px-5 py-3 text-base rounded-xl gap-2",
  icon: "w-11 h-11 rounded-full",
  // 56 px statt 44: fuer Leisten, die man im Gehen und ohne Hinsehen trifft —
  // heute die Anruf-Leiste (0.1.27). 44 waere dort ein Rueckschritt. Wer 56
  // braucht, nimmt diese Groesse, statt sich `p-4 rounded-full` selbst zu malen.
  "icon-lg": "w-14 h-14 rounded-full",
};

/**
 * Aregoland-Standard-Knopf. Aufgabe 1343a: eine Komponente fuer Primary
 * (blau), Sekundaer (grau), Gefahr (rot), Ghost (transparent), Warn
 * (amber, Aufgabe 1356 — FSK-Banner, Hinweise) und Soft (weiche Toenung in
 * einem Bedeutungs-Ton). Touch-Ziel mindestens 44 px in jeder Groesse (EAA).
 * `size="icon"` liefert einen runden 44×44-Icon-Knopf (Back, Plus, Search,
 * Close), `size="icon-lg"` den runden 56×56 fuer die Anruf-Leiste (0.1.27).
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
  const classes = cn(
    "inline-flex items-center justify-center shrink-0",
    "font-semibold whitespace-nowrap",
    "transition-colors",
    "focus-visible:outline-none focus-visible:ring-2",
    "disabled:cursor-not-allowed disabled:opacity-50",
    SIZE[size],
    VARIANT[variant],
    variant === "soft" && SOFT_TONE[tone],
    block && "w-full",
    className,
  );

  return (
    <button ref={ref} type={type ?? "button"} className={classes} {...rest}>
      {children}
    </button>
  );
});

export default Button;
