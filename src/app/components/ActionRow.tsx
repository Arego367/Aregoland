import { useId, type ReactNode } from "react";
import Button, { type ButtonVariant } from "./Button";

// Aufgabe 434c: Kanonische Aktions-/Lösch-Zeile. Davor baute jede Seite ihre
// eigene Zeile aus Icon-Kreis + Name/Unterzeile + einem Knopf rechts
// (Blockierte entsperren, Gerät entfernen, Löschen …) mit harten Farb-Paaren.
// Hier EIN Baustein; Farben aus den Rollen.

export type ActionRowTone = "default" | "danger" | "accent";

const ICON_TONE: Record<ActionRowTone, string> = {
  default: "bg-surface-2 text-fg-muted",
  danger: "bg-danger-soft text-danger",
  accent: "bg-accent-soft text-accent",
};

interface ActionRowProps {
  /** Optionales Icon im runden Feld links (erbt die Ton-Farbe). */
  icon?: ReactNode;
  /** Ton des Icon-Felds. Default „default" (neutral). */
  iconTone?: ActionRowTone;
  title: string;
  /** Optionale Unterzeile (z.B. ID, Status). */
  subtitle?: string;
  /** Beschriftung des Aktions-Knopfs rechts. */
  actionLabel: string;
  /**
   * Optionaler Screenreader-Name für den Knopf (EAA). Nötig, wenn mehrere Zeilen
   * denselben sichtbaren `actionLabel` tragen (z.B. „Zurücknehmen" pro Kind) —
   * sonst klingen alle Knöpfe gleich. Den Kontext (Name/Ziel) hier reinziehen.
   */
  actionAriaLabel?: string;
  onAction: () => void;
  /** Knopf-Variante. Default „secondary". Für Löschen `danger`. */
  actionVariant?: ButtonVariant;
  /** Sperrt den Aktions-Knopf (z.B. Aktion braucht Online-Verbindung). */
  disabled?: boolean;
  /**
   * Warum der Knopf gesperrt ist. Steht bei gesperrtem Knopf SICHTBAR in der
   * Zeile (1347b) — vorher lag der Grund allein im `title`, also hinter einem
   * Mauszeiger, den es auf einem Finger-Gerät nicht gibt. Ein gesperrter Knopf
   * ohne lesbaren Grund ist genau das wortlose „geht nicht", das **P14**
   * verbietet: der Grund steht dort, wo es nicht ging. Wer ihn setzt, schreibt
   * also auch hinein, WER ihn auflösen kann.
   */
  disabledHint?: string;
  /**
   * Title wraps instead of being cut (4331c). For rows whose end carries the
   * point of the line — e.g. an amount „… → Jonas: 12,50 €" — a truncated
   * title hides exactly what the row is about.
   */
  wrapTitle?: boolean;
  /**
   * Only the subtitle wraps (4952g): a short line that must always be read
   * whole — „Daten löschen" says there what a row does to account and AL-ID —
   * breaks onto a new line on small phones instead of being cut.
   * 5356cb: on by default for a danger or warning row (danger/warn button or
   * danger icon) — its subtitle is the warning, and a cut warning says
   * nothing („Danach gibt es kein…"). `false` keeps it on one line.
   */
  wrapSubtitle?: boolean;
  className?: string;
}

/**
 * Aktions-/Lösch-Zeile — Icon links, Titel + Unterzeile mittig, ein Knopf
 * rechts. Für Listen-Einträge mit genau einer Aktion (Entsperren, Entfernen,
 * Löschen). Touch-Ziel des Knopfs ≥ 44 px (über {@link Button}).
 */
export default function ActionRow({
  icon,
  iconTone = "default",
  title,
  subtitle,
  actionLabel,
  actionAriaLabel,
  onAction,
  actionVariant = "secondary",
  disabled = false,
  disabledHint,
  wrapTitle = false,
  wrapSubtitle,
  className,
}: ActionRowProps) {
  const warns = actionVariant === "danger" || actionVariant === "warn" || iconTone === "danger";
  const wrapSub = wrapSubtitle ?? warns;
  const hintId = useId();
  const zeigeGrund = disabled && !!disabledHint;
  // 7295: at very large text the action goes below the words instead of out of the card.
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 p-4 ${className ?? ""}`}>
      <div className="flex-[1_1_min(100%,16ch)] flex items-center gap-3 min-w-0">
        {icon && (
          <span
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${ICON_TONE[iconTone]}`}
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <div className={`text-sm font-medium text-fg ${wrapTitle ? "break-words leading-snug" : "truncate"}`}>{title}</div>
          {subtitle && <div className={`text-xs text-fg-muted ${wrapTitle || wrapSub ? "break-words leading-snug" : "truncate"}`}>{subtitle}</div>}
          {zeigeGrund && (
            // Bewusst OHNE `truncate`: ein abgeschnittener Grund ist kein Grund.
            <p id={hintId} className="text-xs text-warning mt-0.5 leading-snug">{disabledHint}</p>
          )}
        </div>
      </div>
      <Button
        variant={actionVariant}
        size="sm"
        onClick={onAction}
        disabled={disabled}
        title={disabled ? disabledHint : undefined}
        aria-describedby={zeigeGrund ? hintId : undefined}
        aria-label={actionAriaLabel}
        className="shrink-0 ms-auto"
      >
        {actionLabel}
      </Button>
    </div>
  );
}
