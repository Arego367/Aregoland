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
  value: V;
  onChange: (value: V) => void;
  /** Screenreader-Name der Gruppe (Pflicht — es ist eine echte radiogroup). */
  ariaLabel: string;
  className?: string;
}

/**
 * Auswahl-Pillen — eine Zeile gleich breiter Pillen, genau eine ausgewählt.
 * Echte `radiogroup`/`radio`-Semantik, Touch-Ziel ≥ 44 px, Fokus sichtbar.
 * Für kurze Sets (2–4 Optionen) wie „Alle / Eigene Liste / Niemand".
 */
export default function ChoicePills<V extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: ChoicePillsProps<V>) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`flex gap-2 ${className ?? ""}`}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`flex-1 inline-flex items-center justify-center min-h-[44px] px-3 rounded-lg text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              active
                ? "bg-accent-soft text-accent ring-1 ring-accent"
                : "bg-surface-2 text-fg-muted hover:brightness-110"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
