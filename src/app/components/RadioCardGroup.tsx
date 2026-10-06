import type { ReactNode } from "react";
import { Check } from "lucide-react";

// Aufgabe 434c: Kanonische Auswahl-Karten (Radio). Davor baute jede Seite den
// gleichen Block aus `<button>`s mit Icon-Kachel, Titel/Beschreibung und
// rundem Häkchen-Marker neu (Nachrichten von Unbekannten, Kontakt-Anfragen …),
// jeweils mit harten blau-Paaren. Hier EIN Baustein; die Auswahl trägt die
// Akzent-Rolle.

export interface RadioCardOption<V extends string> {
  value: V;
  label: string;
  description?: string;
  /** Optionales Icon in der Kachel links (erbt die Farbe). */
  icon?: ReactNode;
  /**
   * 2990: Diese eine Karte steht da, ist aber nicht wählbar — dieselbe Form wie
   * die ganz deaktivierte Gruppe, nur für eine Zeile. Ist sie die gewählte,
   * bleibt sie als gewählt sichtbar.
   */
  disabled?: boolean;
}

interface RadioCardGroupProps<V extends string> {
  options: RadioCardOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Screenreader-Name der Gruppe (Pflicht — echte radiogroup). */
  ariaLabel: string;
  className?: string;
  /**
   * Ganze Gruppe vorübergehend nicht bedienbar (z.B. während ein Wechsel läuft).
   * SICHTBAR deaktiviert statt stumm ignoriert: ein Klick, bei dem nichts passiert
   * und nichts erklärt, liest sich als kaputter Knopf. Setzt `aria-disabled` an der
   * Gruppe + `disabled` an jeder Karte, damit Screenreader und Tastatur es genauso
   * mitbekommen wie das Auge.
   */
  disabled?: boolean;
}

/**
 * Auswahl-Karten als Liste — gestapelte, anklickbare Karten mit genau einer
 * Auswahl, ausgewählte hervorgehoben (Akzent). Echte `radiogroup`/`radio`-
 * Semantik, Touch-Ziel über das großzügige Padding, Fokus sichtbar.
 */
export default function RadioCardGroup<V extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  disabled = false,
}: RadioCardGroupProps<V>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      className={`rounded-2xl border border-line bg-surface overflow-hidden ${disabled ? "opacity-60" : ""} ${className ?? ""}`}
    >
      {options.map((opt, i) => {
        const active = opt.value === value;
        const off = disabled || !!opt.disabled;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={off}
            onClick={() => onChange(opt.value)}
            className={`w-full flex items-start gap-3 p-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${
              i > 0 ? "border-t border-line" : ""
            } ${off ? "cursor-not-allowed" : active ? "bg-accent/10" : "hover:bg-surface-2"} ${
              off && active ? "bg-accent/10" : ""
            } ${opt.disabled && !disabled ? "opacity-60" : ""}`}
          >
            {opt.icon && (
              <span
                className={`p-2 rounded-lg shrink-0 ${active ? "bg-accent/20 text-accent" : "bg-surface-2 text-fg-muted"}`}
                aria-hidden="true"
              >
                {opt.icon}
              </span>
            )}
            <div className="flex-1 min-w-0">
              <div className={`text-sm font-medium ${active ? "text-accent" : "text-fg"}`}>{opt.label}</div>
              {opt.description && <div className="text-xs text-fg-muted mt-0.5">{opt.description}</div>}
            </div>
            <span
              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                active ? "bg-accent border-accent" : "border-fg-muted"
              }`}
              aria-hidden="true"
            >
              {active && <Check size={12} className="text-accent-fg" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
