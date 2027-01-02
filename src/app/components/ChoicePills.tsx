// Aufgabe 434c: Kanonische Auswahl-Pillen (segmentierte Auswahl). Davor baute
// jede Seite ihre eigene `flex gap-2` aus `flex-1 rounded-lg`-Knöpfen mit
// eigener Aktiv-Optik (mal blau, mal rot-für-„Niemand"). Hier EIN Stil: die
// ausgewählte Pille trägt die Akzent-Rolle (Farb-System, Abschnitt B — EINE
// Farbe für „ausgewählt"), die anderen sitzen neutral auf der zweiten Fläche.

export interface ChoicePillOption<V extends string> {
  value: V;
  label: string;
}

interface ChoicePillsProps<V extends string> {
  options: ChoicePillOption<V>[];
  /**
   * `null` = nothing chosen yet: no pill lights up and every radio stays
   * `aria-checked="false"`. For a value this device does not know
   * (`0 App Module.md` 0.1.65) — never as a stand-in for a real choice.
   */
  value: V | null;
  onChange: (value: V) => void;
  /** Screenreader-Name der Gruppe (Pflicht — es ist eine echte radiogroup). */
  ariaLabel: string;
  className?: string;
  /**
   * Ganze Reihe vorübergehend nicht bedienbar (Kind-Konto ohne Freigabe,
   * schreibgeschütztes Haus). SICHTBAR gesperrt statt stumm ignoriert: eine
   * Reihe, in der nichts passiert und nichts erklärt, liest sich als kaputt.
   * Setzt `aria-disabled` an der Gruppe, `disabled` an jeder Pille und dimmt
   * sichtbar; die aktive Pille behält ihre Tönung. Wortgleich zu
   * `RadioCardGroup` (0.1.16) — NIE stattdessen den Tipp im `onChange`
   * verschlucken.
   */
  disabled?: boolean;
}

/**
 * The look of one pill, on or off — also for a lone switch pill beside a
 * field (5310: „Alle" beside „Sichtbare Aufgaben", role switch).
 */
export function choicePillClass(active: boolean, disabled = false): string {
  return `inline-flex items-center justify-center min-h-[44px] px-3 rounded-lg border text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
    disabled ? "cursor-not-allowed" : ""
  } ${
    active
      ? "bg-accent-soft text-accent border-accent ring-1 ring-accent"
      : // `hover:brightness-110` nur, wenn die Reihe bedienbar ist —
        // die Hover-Regel greift im Browser auch an einem gesperrten
        // Knopf und liesse ihn ansprechbar aussehen.
        `bg-surface-2 text-fg-muted border-line-strong hover:border-fg-muted active:border-fg disabled:hover:border-line-strong`
  }`;
}

/**
 * 7295: at large text the pills that no longer fit beside each other go to the
 * next line and fill it (`flex-wrap`); while all fit, the row is as before.
 *
 * Auswahl-Pillen — eine Zeile gleich breiter Pillen, höchstens eine ausgewählt
 * (keine, solange der Wert unbekannt ist).
 * Echte `radiogroup`/`radio`-Semantik, Touch-Ziel ≥ 44 px, Fokus sichtbar.
 * Für kurze Sets (2–4 Optionen) wie „Alle / Eigene Liste / Niemand".
 */
export default function ChoicePills<V extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  disabled = false,
}: ChoicePillsProps<V>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      className={`flex flex-wrap gap-2 ${disabled ? "opacity-60" : ""} ${className ?? ""}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={`flex-1 max-w-full ${choicePillClass(active, disabled)}`}
          >
            <span className="min-w-0 wrap-break-word">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
