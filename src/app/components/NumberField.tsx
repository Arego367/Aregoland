import { useEffect, useId, useMemo, useRef, useState, type FocusEventHandler } from "react";
import { useTranslation } from "@/i18n/react";
import {
  decimalSeparator,
  formatNumberValue,
  parseNumberText,
  sanitizeNumberInput,
} from "@/app/lib/number-field-format";

/**
 * NumberField (0 App Module.md 0.1.31) — kanonisches Zahlen-Eingabefeld: der
 * Nutzer TIPPT eine Zahl selbst ein (statt aus festen Stufen zu wählen). Rechts
 * eine optionale Einheit-Aufschrift (z.B. „GB"). LEERES Feld = `null` (der
 * Aufrufer deutet das, z.B. „Unbegrenzt"). Ersetzt die pro Seite inline
 * zusammengebauten rohen `<input type="number">`-Felder.
 *
 * VERBINDLICH: das Feld ist ein gewöhnliches Textfeld und deutet die Zahl
 * selbst — kein natives `<input type="number">`, aus demselben Grund, aus dem
 * das native `<select>` beim Auswahl-Feld (0.1.32) rausflog. Die native Form
 * brachte zwei echte Schäden mit:
 *
 * 1. Der Browser räumte den getippten Wert auf, bevor der Baustein ihn sah. Ob
 *    „2,50" eingebbar war, entschied die Sprache des BROWSERS statt der
 *    eingestellten App-Sprache, die den Platzhalter „2,50" hinschreibt — passte
 *    beides nicht zusammen, wurde aus „2,50" still „250" und rutschte so unter
 *    jeder Obergrenze durch.
 * 2. Mausrad und Pfeiltasten verstellten den Wert, solange das Feld den Fokus
 *    hatte — in einem scrollbaren Bogen unbemerkt. Ohne native Form gibt es
 *    keine Spinner und nichts zu verstellen.
 *
 * Controlled über `value`, aber mit lokalem Text-Puffer, damit Tippen (leer,
 * Kommastelle, halbe Eingabe) ungestört bleibt und der äußere Wert die Eingabe
 * nicht mitten im Tippen überschreibt. Die Deutung selbst liegt in
 * `number-field-format.ts` (rein, ohne Oberfläche prüfbar).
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
  /**
   * Nachkommastellen erlaubt (Vorgabe **aus**). Aus → nur Ziffern,
   * `inputMode="numeric"`; an → Komma UND Punkt als Trenner,
   * `inputMode="decimal"`. Geldbeträge, Tempo (MB/s) und Kapazität sind
   * `decimal`, Stückzahlen und Minuten nicht.
   */
  decimal?: boolean;
  /**
   * Semantik-Hinweise für den Aufrufer — das Feld kappt NICHT bei jedem
   * Tastendruck, sonst stört es das Tippen (z.B. die „0" vor „0,5"). Wer die
   * Grenzen durchsetzen will, tut es im `onChange`. Das Einzige, was `min` am
   * Feld selbst bewirkt: ist es ≥ 0, nimmt das Feld gar kein Minus an — eine
   * negative Zahl kann dort nicht gemeint sein.
   */
  min?: number;
  max?: number;
  /**
   * `max` als harte Grenze (3393b): eine Eingabe darüber wird sofort zu `max`,
   * Feld und Wert zeigen dann genau `max`. Nur für Felder, deren Aufrufer
   * keine eigene Meldung für „zu groß" hat — Weitertippen kann eine Zahl über
   * `max` nie wieder kleiner machen, das Tippen stört es also nicht.
   */
  clampToMax?: boolean;
  /**
   * Höchstzahl der Zeichen im Feld — wie beim Eingabefeld (0.1.37). Für Felder,
   * deren Breite eine absurd lange Zahl gar nicht fassen kann (Dauer, 0.1.18).
   */
  maxLength?: number;
  /**
   * Fläche des Feldes aus den Theme-Rollen (0.1.2). Vorgabe `surface`; das
   * Dauer-Feld (0.1.18) sitzt auf `surface-2`. KEIN freies `className` dafür —
   * zwei Flächen-Klassen an einem Element entscheidet die Reihenfolge im
   * erzeugten CSS, nicht die im Aufruf.
   */
  surface?: "surface" | "surface-2";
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
  decimal = false,
  min,
  max,
  clampToMax = false,
  maxLength,
  surface = "surface",
  id,
  disabled,
  onBlur,
  className,
}: NumberFieldProps) {
  const { i18n } = useTranslation();
  const autoId = useId();
  const inputId = id ?? autoId;
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Der Trenner der APP-Sprache, nicht der des Browsers — genau darum geht es.
  const separator = useMemo(() => decimalSeparator(i18n.language), [i18n.language]);
  const allowNegative = min === undefined || min < 0;
  const [text, setText] = useState(() => formatNumberValue(value, separator));

  // Von außen geänderten Wert übernehmen — aber NUR, wenn er etwas anderes
  // meint als das gerade Getippte (sonst würde ein gleicher Wert das Tippen
  // stören). Wechselt nur die Sprache, wird der Trenner umgeschrieben, solange
  // niemand im Feld tippt.
  useEffect(() => {
    const shown = formatNumberValue(value, separator);
    if (parseNumberText(text) !== value) {
      setText(shown);
      return;
    }
    if (shown !== text && inputRef.current !== document.activeElement) setText(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, separator]);

  const handle = (raw: string) => {
    const cleaned = sanitizeNumberInput(raw, { decimal, allowNegative });
    setText(cleaned);
    const parsed = parseNumberText(cleaned);
    // Halbe Eingabe („-", „,") → Text bleibt stehen, kein Wert nach außen.
    if (parsed === undefined) return;
    if (clampToMax && max !== undefined && parsed !== null && parsed > max) {
      setText(formatNumberValue(max, separator));
      onChange(max);
      return;
    }
    onChange(parsed);
  };

  // Beim Verlassen steht der Trenner der App-Sprache da: was der Nutzer stehen
  // lässt, ist dann auch die Form, in der das Feld die Zahl von außen zeigt.
  // Eine halbe Eingabe fällt auf den echten Wert zurück.
  const handleBlur: FocusEventHandler<HTMLInputElement> = (e) => {
    const parsed = parseNumberText(text);
    setText(formatNumberValue(parsed === undefined ? value : parsed, separator));
    onBlur?.(e);
  };

  return (
    <div
      // Aussen `border-line-strong` — die Huelle IST das Feld (0.1.2, WCAG
      // 1.4.11). Der Trenner zur Einheit unten bleibt `border-line`: er ist ein
      // Trennstrich INNERHALB des Feldes, keine Bedienelement-Begrenzung.
      className={`flex items-stretch rounded-xl border border-line-strong ${surface === "surface-2" ? "bg-surface-2" : "bg-surface"} overflow-hidden focus-within:ring-2 focus-within:ring-accent ${className ?? ""}`}
    >
      <input
        id={inputId}
        ref={inputRef}
        // Textfeld, KEIN `type="number"` — siehe Kopf. Für Hilfstechnik ist es
        // damit ein Textfeld mit Beschriftung, kein `spinbutton`; die Grenzen
        // sagt die Hilfszeile des Aufrufers, nicht das Feld.
        type="text"
        inputMode={decimal ? "decimal" : "numeric"}
        autoComplete="off"
        value={text}
        onChange={(e) => handle(e.target.value)}
        onBlur={handleBlur}
        aria-label={ariaLabel}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        className="flex-1 min-w-[calc(3ch+24px)] bg-transparent px-3 min-h-[44px] text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-50"
      />
      {unit && (
        <span
          className="flex items-center min-w-0 px-3 text-sm text-fg-muted border-s border-line select-none"
          aria-hidden="true"
        >
          {unit}
        </span>
      )}
    </div>
  );
}
