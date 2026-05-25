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

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white disabled:bg-gray-700 disabled:text-gray-500 focus-visible:ring-blue-500",
  secondary:
    "bg-gray-800 hover:bg-gray-700 active:bg-gray-900 text-white disabled:bg-gray-800 disabled:text-gray-500 focus-visible:ring-gray-500",
  danger:
    "bg-red-600 hover:bg-red-500 active:bg-red-700 text-white disabled:bg-gray-700 disabled:text-gray-500 focus-visible:ring-red-500",
  ghost:
    "bg-transparent hover:bg-white/10 active:bg-white/15 text-gray-200 hover:text-white disabled:text-gray-600 disabled:hover:bg-transparent focus-visible:ring-blue-500",
  warn:
    "bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white disabled:bg-gray-700 disabled:text-gray-500 focus-visible:ring-amber-500",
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
 * Eigenbau statt shadcn-`Button`: die App malt mit harten Tailwind-Farben
 * (`bg-blue-600`), nicht mit shadcn-Tokens (`bg-primary`). `cva` und der
 * `Slot`-Wrapper bringen mehr Abhaengigkeiten als wir brauchen.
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
    "disabled:cursor-not-allowed",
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
