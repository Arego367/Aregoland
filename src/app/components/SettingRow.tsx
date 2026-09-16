import Toggle from "./Toggle";

// Aufgabe 434c: Kanonische Schalter-Zeile (Struktur A: „Titel + graue
// Erklärung + Schalter rechts"). Davor baute jede Seite die gleiche
// `flex items-center justify-between` mit Titel, gemutetem Text und einem
// `<Toggle>` selbst zusammen. Hier EIN Baustein.

interface SettingRowProps {
  title: string;
  /** Graue Erklärzeile unter dem Titel — bei einer Wert-Zeile der Wert. */
  description?: string;
  /**
   * Eine eigene Erklärung dieser Zeile, als eigene Zeile UNTER `description`.
   * Getrennt, weil `description` oft ein Wert ist („40 Einträge · 8 KB") und ein
   * angehängter Satz dessen Trenner zweierlei heißen ließe (0.1.17). Eng getippt
   * statt freiem Inhalt: was eine Zeile tragen darf, entscheidet der Baustein.
   */
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Teilweise-Zustand für Sammel-Schalter (siehe {@link Toggle}). */
  indeterminate?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Schalter-Zeile — Titel + optionale graue Erklärung links, Schalter rechts.
 * Der Schalter erbt den Titel als Screenreader-Namen. „An" ist die Akzent-
 * Rolle (siehe {@link Toggle}).
 */
export default function SettingRow({
  title,
  description,
  hint,
  checked,
  onChange,
  indeterminate,
  disabled,
  className,
}: SettingRowProps) {
  return (
    <div className={`flex items-center justify-between gap-4 ${className ?? ""}`}>
      <div className="min-w-0">
        <div className="text-sm font-medium text-fg">{title}</div>
        {description && <div className="text-xs text-fg-muted mt-0.5 leading-snug">{description}</div>}
        {hint && <div className="text-xs text-fg-muted mt-0.5 leading-snug">{hint}</div>}
      </div>
      <Toggle
        checked={checked}
        onChange={onChange}
        indeterminate={indeterminate}
        disabled={disabled}
        aria-label={title}
      />
    </div>
  );
}
