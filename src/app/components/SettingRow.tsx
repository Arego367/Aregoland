import Toggle from "./Toggle";

// Aufgabe 434c: Kanonische Schalter-Zeile (Struktur A: „Titel + graue
// Erklärung + Schalter rechts"). Davor baute jede Seite die gleiche
// `flex items-center justify-between` mit Titel, gemutetem Text und einem
// `<Toggle>` selbst zusammen. Hier EIN Baustein.

interface SettingRowProps {
  title: string;
  /** Graue Erklärzeile unter dem Titel. */
  description?: string;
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
