import type { ReactNode } from "react";

// Aufgabe 1342a: Settings-Card-Pattern aus Tester-Bericht 1328 (Abschnitt 6).
// Vor der Welle gab es ~50 div-Container mit `bg-gray-800/XX rounded-2xl
// border border-gray-700/YY p-Z`, die alle dieselbe Optik anpeilten, aber
// in Alpha (30/40/50/60/80), Padding (3/4/5/6/8) und Border-Variante
// (Volltext gegenueber Plain) auseinanderdrifteten. Diese Komponente
// schreibt das de-facto-Pattern als einzige Quelle fest.

export type SettingsCardPadding = "none" | "sm" | "md" | "lg" | "xl";

interface SettingsCardProps {
  /** sm=p-3, md=p-4 (default), lg=p-5, xl=p-6, none=ohne Padding (Listen-Container). */
  padding?: SettingsCardPadding;
  /** Aktiv-/Eigen-Markierung: blauer Rand statt grauem. */
  highlighted?: boolean;
  /** Zusatz-Klassen (z.B. space-y-3, opacity-60). */
  className?: string;
  children: ReactNode;
}

const PADDING: Record<SettingsCardPadding, string> = {
  none: "",
  sm: "p-3",
  md: "p-4",
  lg: "p-5",
  xl: "p-6",
};

export default function SettingsCard({
  padding = "md",
  highlighted,
  className,
  children,
}: SettingsCardProps) {
  // Aufgabe 434c: Farb-Rollen statt harter Grau-/Blau-Paare. Fläche = surface,
  // Rand = line; die Aktiv-Markierung nimmt die Akzent-Rolle.
  const classes = [
    "bg-surface rounded-2xl border overflow-hidden",
    highlighted ? "border-accent" : "border-line",
    PADDING[padding],
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return <div className={classes}>{children}</div>;
}
