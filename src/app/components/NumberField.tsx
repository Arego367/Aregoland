import { useEffect, useId, useState, type FocusEventHandler } from "react";

/**
 * NumberField (0 App Modul.md 0.1.31) — kanonisches Zahlen-Eingabefeld: der
 * Nutzer TIPPT eine Zahl selbst ein (statt aus festen Stufen zu wählen). Rechts
 * eine optionale Einheit-Aufschrift (z.B. „GB"). LEERES Feld = `null` (der
 * Aufrufer deutet das, z.B. „Unbegrenzt"). Ersetzt die pro Seite inline
 * zusammengebauten rohen `<input type="number">`-Felder.
 *
 * Controlled über `value` (Zahl | `null`), aber mit lokalem Text-Puffer, damit
 * Tippen (leer, Kommastelle, halbe Eingabe) ungestört bleibt und der äußere Wert
 * die Eingabe nicht mitten im Tippen überschreibt. Komma wird als Punkt gedeutet;
 * `min`/`max` begrenzen; ungültige Eingabe lässt den Wert unberührt.
 */
interface NumberFieldProps {
  /** Aktueller Wert oder `null` (leeres Feld). */
  value: number | null;
  /** Neuer Wert (`null` = Feld geleert). */
  onChange: (value: number | null) => void;
  /** Screenreader-Name (Pflicht, EAA). */
  ariaLabel: string;
  /** Einheit-Aufschrift rechts, z.B. „GB". */
  unit?: string;
  /** Platzhalter bei leerem Feld, z.B. „Unbegrenzt". */
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Feste Id fürs Feld (für eine sichtbare `<label htmlFor>`); sonst automatisch. */
  id?: string;
  disabled?: boolean;
  /**
   * Beim Verlassen des Feldes — für Aufrufer, die erst dann speichern/neu
   * rechnen wollen (bei jedem Tastendruck wäre es zu früh). Reiner
   * Durchreich-Prop wie bei `TextField` (0.1.37), ändert nichts am Aussehen.
   */
  onBlur?: FocusEventHandler<HTMLInputElement>;
  className?: string;
}

export default function NumberField({
  value,
  onChange,
  ariaLabel,
  unit,
  placeholder,
  min,
  max,
  step,
  id,
  disabled,
  onBlur,
  className,
}: NumberFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [text, setText] = useState(() => (value === null ? "" : String(value)));

  // Von außen geänderten Wert übernehmen — aber NUR, wenn er sich vom aktuell
  // Getippten unterscheidet (sonst würde ein gleicher Wert das Tippen stören).
  useEffect(() => {
    const cur = text.trim() === "" ? null : Number(text.replace(",", "."));
    if (cur !== value) setText(value === null ? "" : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handle = (raw: string) => {
    setText(raw);
    const trimmed = raw.trim();
    if (trimmed === "") {
      onChange(null);
      return;
    }
    const n = Number(trimmed.replace(",", "."));
    if (!Number.isFinite(n)) return; // ungültig → Text bleibt, kein Wert nach außen
    // Nicht bei jedem Tastendruck kappen (das stört das Tippen, z.B. „0" vor
    // „0,5"); `min`/`max` sind Feld-Hinweise (Spinner), der Aufrufer prüft die
    // Semantik. Negatives fängt der Aufrufer/`min` ab.
    onChange(n);
  };

  return (
    <div
      // Aussen `border-line-strong` — die Huelle IST das Feld (0.1.2, WCAG
      // 1.4.11). Der Trenner zur Einheit unten bleibt `border-line`: er ist ein
      // Trennstrich INNERHALB des Feldes, keine Bedienelement-Begrenzung.
      className={`flex items-stretch rounded-xl border border-line-strong bg-surface overflow-hidden focus-within:ring-2 focus-within:ring-accent ${className ?? ""}`}
    >
      <input
        id={inputId}
        type="number"
        inputMode="decimal"
        value={text}
        onChange={(e) => handle(e.target.value)}
        onBlur={onBlur}
        aria-label={ariaLabel}
        placeholder={placeholder}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className="flex-1 min-w-0 bg-transparent px-3 min-h-[44px] text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-50"
      />
      {unit && (
        <span
          className="flex items-center px-3 text-sm text-fg-muted border-s border-line select-none"
          aria-hidden="true"
        >
          {unit}
        </span>
      )}
    </div>
  );
}
