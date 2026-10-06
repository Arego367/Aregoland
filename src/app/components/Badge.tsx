import type { ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";
import { cn } from "./ui/utils";

// Schildchen (`0 App Module.md` 0.1.39) — das kleine Etikett am Inhalt, in zwei
// Formen:
//   * Merkmal — ein Wort oder Symbol direkt am Inhalt („FSK 12", „Verwalter",
//     „Entwurf", ein Datei-Schlagwort), optional mit Entfernen-Kreuz.
//   * Zähler — die kleine Zahl-Blase am Element (ungelesene Nachrichten,
//     offene Anfragen).
//
// Ersetzt die überall einzeln zusammengesetzten Mini-Pillen
// (`inline-flex … rounded-full px-2 py-0.5 text-[10px] …`) mit ihren je eigenen
// Farben und Größen.
//
// Abgrenzung: Wird ein SATZ daraus, ist es eine Hinweisbox (0.1.12) oder eine
// Status-Karte (0.1.13) — ein Schildchen sagt EIN Wort oder EINE Zahl. Der
// Punkt am Avatar bleibt `StatusDot` (0.1.3).

export type BadgeTone =
  | "neutral"
  | "accent"
  | "warning"
  | "danger"
  | "amber"
  | "green"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "violet"
  | "pink";

// Volle Klassen-Literale, damit der Tailwind-Scanner sie generiert (keine
// dynamische `bg-icon-${tone}-soft`-Interpolation).
//
// Merkmal = weiche Tönung: es sitzt NEBEN dem Inhalt und soll ihn nicht
// überschreien.
const SOFT: Record<BadgeTone, string> = {
  neutral: "bg-surface-2 text-fg-muted",
  accent: "bg-accent-soft text-accent",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  amber: "bg-icon-amber-soft text-icon-amber",
  green: "bg-icon-green-soft text-icon-green",
  teal: "bg-icon-teal-soft text-icon-teal",
  cyan: "bg-icon-cyan-soft text-icon-cyan",
  blue: "bg-icon-blue-soft text-icon-blue",
  indigo: "bg-icon-indigo-soft text-icon-indigo",
  violet: "bg-icon-violet-soft text-icon-violet",
  pink: "bg-icon-pink-soft text-icon-pink",
};

// Zähler = voll-deckend: er sitzt AUF dem Inhalt (an der Ecke eines Avatars,
// einer Kachel) und muss sich von allem abheben, worauf er gerade liegt. Eine
// transparente Tönung würde dort mit dem Untergrund verschwimmen.
// Weiß auf den Palette-Tönen ist die dokumentierte Paarung (0.1.2).
const SOLID: Record<BadgeTone, string> = {
  neutral: "bg-surface-2 text-fg",
  accent: "bg-accent text-accent-fg",
  warning: "bg-warning text-warning-fg",
  danger: "bg-danger text-danger-fg",
  amber: "bg-icon-amber-solid text-white",
  green: "bg-icon-green-solid text-white",
  teal: "bg-icon-teal-solid text-white",
  cyan: "bg-icon-cyan-solid text-white",
  blue: "bg-icon-blue-solid text-white",
  indigo: "bg-icon-indigo-solid text-white",
  violet: "bg-icon-violet-solid text-white",
  pink: "bg-icon-pink-solid text-white",
};

interface BadgeBase {
  /** Ton aus den Rollen (0.1.2). Default `neutral`. */
  tone?: BadgeTone;
  className?: string;
}

type RemovableProps =
  // Wer ein Entfernen-Kreuz setzt, muss es benennen — der Baustein trägt keinen
  // eingebauten UI-Text (wie `EntityCard`, 0.1.9).
  | { onRemove: () => void; removeLabel: string }
  | { onRemove?: undefined; removeLabel?: undefined };

type FeatureProps = BadgeBase &
  RemovableProps & {
    form?: "feature";
    /** Das eine Wort bzw. Symbol. */
    children: ReactNode;
    /** Rein schmückendes Symbol davor (`aria-hidden`). */
    icon?: LucideIcon;
    /** Nur nötig, wenn das Schildchen selbst kein lesbares Wort trägt. */
    ariaLabel?: string;
  };

type CountProps = BadgeBase & {
  form: "count";
  /** Die Zahl. `0` rendert nichts — ein leerer Zähler ist keine Information. */
  count: number;
  /**
   * Pflicht: derselbe Stand in Worten („3 ungelesen"). Farbe und Position
   * allein tragen nie die Bedeutung (0.3) — und die gekappte Anzeige („99+")
   * ist keine Zahl, die man vorlesen möchte.
   */
  ariaLabel: string;
  /** Ab hier wird gekappt („99+"). Default 99. */
  max?: number;
};

export type BadgeProps = FeatureProps | CountProps;

// Gemeinsame Hülle beider Formen: Rundung, Schrift und Abstände aus den Rollen
// (0.1.2) — keine festen px-Größen.
const SHELL = "inline-flex items-center justify-center rounded-full font-semibold leading-none";

/**
 * Schildchen — Merkmal oder Zähler. Siehe `0 App Module.md` 0.1.39.
 */
export default function Badge(props: BadgeProps) {
  const tone = props.tone ?? "neutral";

  if (props.form === "count") {
    const { count, ariaLabel, max = 99, className } = props;
    if (count <= 0) return null;
    return (
      <span
        // Die Blase ist rund und bleibt es auch bei einstelligen Zahlen
        // (`min-w` = Höhe), wächst aber mit mehrstelligen mit.
        className={cn(SHELL, SOLID[tone], "min-w-[1.25rem] h-5 px-1.5 text-[0.7rem]", className)}
        // 2955bx: with a label the count is an image with a name — on a
        // roleless span the aria-label is not exposed to screen readers.
        role={ariaLabel ? "img" : undefined}
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        {count > max ? `${max}+` : count}
      </span>
    );
  }

  const { children, icon: Icon, ariaLabel, onRemove, removeLabel, className } = props;

  return (
    <span
      className={cn(
        SHELL,
        SOFT[tone],
        "gap-1 text-xs",
        // Mit Entfernen-Kreuz ist das Schildchen ein Bedienelement und hält das
        // Tap-Ziel (EAA, 0.3): die ganze Pille wird 44 px hoch, das Kreuz darin
        // 44 px breit. Bewusst KEIN durchsichtiger Trefferbereich mit
        // negativem Außenabstand (Toggle-Muster) — in einer umgebrochenen
        // Schlagwort-Reihe würden sich die Trefferbereiche zweier Zeilen
        // überlappen und Tipper stehlen.
        onRemove ? "min-h-[44px] ps-3 pe-0" : "px-2 py-0.5",
        className,
      )}
      aria-label={ariaLabel}
    >
      {Icon && <Icon size={12} aria-hidden="true" className="shrink-0" />}
      <span className="truncate">{children}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel}
          className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
