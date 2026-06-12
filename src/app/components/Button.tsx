import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./ui/utils";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "warn";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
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
};

const SIZE: Record<ButtonSize, string> = {
  sm: "min-h-[44px] px-3 text-sm rounded-lg gap-1.5",
  md: "min-h-[44px] px-4 py-2.5 text-sm rounded-xl gap-2",
  lg: "min-h-[48px] px-5 py-3 text-base rounded-xl gap-2",
  icon: "w-11 h-11 rounded-full",
};

/**
 * Aregoland-Standard-Knopf. Aufgabe 1343a: eine Komponente fuer Primary
 * (blau), Sekundaer (grau), Gefahr (rot), Ghost (transparent) und Warn
 * (amber, Aufgabe 1356 — FSK-Banner, Hinweise). Touch-Ziel mindestens 44 px
 * in jeder Groesse (EAA). `size="icon"` liefert einen runden 44×44-Icon-Knopf
 * (Back, Plus, Search, Close).
 *
 * Eigenbau statt shadcn-`Button`: die App malt mit den eigenen Farb-Rollen
 * (`bg-accent`, Aufgabe 434c), nicht mit shadcn-Tokens (`bg-primary`). `cva`
 * und der `Slot`-Wrapper bringen mehr Abhaengigkeiten als wir brauchen.
 */
const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", block, className, type, children, ...rest },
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
