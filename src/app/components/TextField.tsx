import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MutableRefObject,
} from "react";
import { AlertCircle, Eye, EyeOff, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "./ui/utils";

// Das kanonische Feld für GETIPPTE Eingaben (`0 App Modul.md` 0.1.37). Löst die
// roh in die Seiten geschriebenen `<input>`/`<textarea>` ab — jedes davon mit
// selbst zusammengesetzten Klassen, weshalb das Erscheinungsbild dort nicht
// greift.
//
// Aussehen komplett aus den Theme-Rollen (0.1.2): Fläche `bg-surface`, Rand
// `border-line`, Schrift `text-fg`/`text-fg-muted`, Fehler in der Gefahr-Rolle,
// Fokus-Ring in der Akzent-Rolle. Rundung, Abstände und Schriftgröße kommen aus
// den Theme-Kanälen (`--radius-scale`, `--spacing`, `--font-size`) — nichts ist
// fest verdrahtet, darum gibt es auch keinen Prop, der die Feld-Optik von außen
// übersteuert (`className` ist für Breite/Fluss des Feldes gedacht).
//
// Abgrenzung: Zahl → `NumberField` (0.1.31). Dauer → `DurationInput` (0.1.18).
// Eine Möglichkeit aus vielen → `SelectField` (0.1.32). Mehrere aus einer festen
// Menge → `MultiSelect` (0.1.38). Formatierter Text (Nachricht, Tagebuch) → die
// Formatier-Leiste (0.1.25) auf der Form `multiline`, kein Zweit-Editor.

/**
 * Die Formen des Feldes. `date`/`time` folgen mit dem eigenen Auswähler
 * (0.1.37) und bauen auf derselben Hülle auf.
 */
export type TextFieldForm = "text" | "multiline" | "password" | "search";

export type TextFieldElement = HTMLInputElement | HTMLTextAreaElement;

interface TextFieldBaseProps {
  /** Aktueller Text (controlled). */
  value: string;
  onChange: (value: string) => void;
  /** Form des Feldes. Default `text` (einzeilig). */
  form?: TextFieldForm;
  /** Hilfszeile unter dem Feld. Ein `error` tritt an ihre Stelle. */
  hint?: string;
  /**
   * Fehlertext unter dem Feld — Gefahr-Rolle **plus** Symbol und `aria-invalid`,
   * denn Farbe allein trägt nie die Bedeutung (0.3).
   */
  error?: string;
  placeholder?: string;
  /** Feste Id des Feldes; sonst automatisch (die Beschriftung hängt so oder so). */
  id?: string;
  /** Zusätzliche Beschreibung (Id eines Textes, der schon woanders steht). */
  ariaDescribedBy?: string;
  /** `sm` = kleinere Schrift für dichte Zeilen. Höhe bleibt ≥ 44 px (EAA). */
  size?: "sm" | "md";
  /** Start-Zeilen der Form `multiline`. Default 3. */
  rows?: number;
  /** Ab so vielen Zeilen wächst `multiline` nicht weiter, sondern scrollt. Default 8. */
  maxRows?: number;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "url" | "numeric" | "decimal" | "search";
  spellCheck?: boolean;
  maxLength?: number;
  name?: string;
  onFocus?: FocusEventHandler<TextFieldElement>;
  onBlur?: FocusEventHandler<TextFieldElement>;
  onKeyDown?: KeyboardEventHandler<TextFieldElement>;
  /** Zusatz-Klassen des äußeren Blocks (Breite, Fluss) — nicht für die Feld-Optik. */
  className?: string;
}

/**
 * Entweder eine sichtbare Beschriftung (echte `<label htmlFor>`-Verbindung) oder
 * ein `ariaLabel` — namenlos darf kein Feld sein (EAA). Der Typ erzwingt das,
 * statt es nur zu dokumentieren.
 */
type TextFieldLabelProps =
  | { label: string; ariaLabel?: string }
  | { label?: undefined; ariaLabel: string };

export type TextFieldProps = TextFieldBaseProps & TextFieldLabelProps;

/** Die Hülle — Fläche, Rand, Rundung und Fokus-Ring aus den Rollen. */
const SHELL_BASE =
  "flex items-stretch w-full rounded-xl border bg-surface overflow-hidden transition-colors focus-within:ring-2 focus-within:ring-accent";

/** Feld-Fläche: trägt selbst Höhe und Innenabstand, damit die Hülle randlos bleibt. */
const CONTROL_BASE =
  "flex-1 min-w-0 bg-transparent text-fg placeholder:text-fg-muted focus:outline-none disabled:cursor-not-allowed";

/** Knopf im Feld (Auge, Leeren-Kreuz) — eigenes 44 × 44-Ziel, Ring nach innen. */
const INNER_BUTTON =
  "shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset disabled:opacity-50 disabled:cursor-not-allowed";

/** Zeilenhöhe der `multiline`-Form messen — `normal` liefert keine Zahl. */
function lineHeightOf(style: CSSStyleDeclaration): number {
  const parsed = parseFloat(style.lineHeight);
  if (Number.isFinite(parsed)) return parsed;
  const fontSize = parseFloat(style.fontSize);
  return Number.isFinite(fontSize) ? fontSize * 1.5 : 20;
}

const TextField = forwardRef<TextFieldElement, TextFieldProps>(function TextField(
  {
    value,
    onChange,
    form = "text",
    label,
    ariaLabel,
    hint,
    error,
    placeholder,
    id,
    ariaDescribedBy,
    size = "md",
    rows = 3,
    maxRows = 8,
    disabled,
    readOnly,
    required,
    autoFocus,
    autoComplete,
    inputMode,
    spellCheck,
    maxLength,
    name,
    onFocus,
    onBlur,
    onKeyDown,
    className,
  },
  ref,
) {
  const { t } = useTranslation();
  const autoId = useId();
  const inputId = id ?? `${autoId}-field`;
  const hintId = `${autoId}-hint`;
  const errorId = `${autoId}-error`;
  const innerRef = useRef<TextFieldElement | null>(null);
  const [revealed, setRevealed] = useState(false);

  const setRefs = useCallback(
    (node: TextFieldElement | null) => {
      innerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as MutableRefObject<TextFieldElement | null>).current = node;
    },
    [ref],
  );

  // Die mehrzeilige Form wächst mit dem Text: Höhe zurücksetzen, echte
  // Inhaltshöhe messen, auf `maxRows` deckeln — danach scrollt das Feld.
  const grow = useCallback(() => {
    const el = innerRef.current;
    if (!el || form !== "multiline") return;
    const area = el as HTMLTextAreaElement;
    const style = getComputedStyle(area);
    const border =
      (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const max = lineHeightOf(style) * maxRows + padding + border;
    area.style.height = "auto";
    const needed = area.scrollHeight + border;
    area.style.height = `${Math.min(needed, max)}px`;
    area.style.overflowY = needed > max ? "auto" : "hidden";
  }, [form, maxRows]);

  useLayoutEffect(grow, [grow, value]);

  // Eine schmalere Spalte bricht den Text anders um — dann neu messen.
  useEffect(() => {
    if (form !== "multiline") return;
    window.addEventListener("resize", grow);
    return () => window.removeEventListener("resize", grow);
  }, [form, grow]);

  // Der Fehler ersetzt die Hilfszeile (zwei Zeilen übereinander wären doppelt
  // gemoppelt) und wird darum auch zuerst vorgelesen.
  const describedBy =
    [error ? errorId : hint ? hintId : null, ariaDescribedBy].filter(Boolean).join(" ") || undefined;

  const isSearch = form === "search";
  const isPassword = form === "password";
  const showClear = isSearch && value !== "" && !disabled && !readOnly;

  const clearSearch = () => {
    onChange("");
    // Ohne das säße der Fokus nach dem Leeren auf einem Knopf, der gerade
    // verschwindet — der Tastatur-Nutzer landet sonst am Seitenanfang (EAA).
    innerRef.current?.focus();
  };

  const shared = {
    id: inputId,
    name,
    value,
    placeholder,
    disabled,
    readOnly,
    required,
    autoFocus,
    autoComplete,
    spellCheck,
    maxLength,
    "aria-label": ariaLabel,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    onFocus,
    onBlur,
    onKeyDown,
  } as const;

  const textSize = size === "sm" ? "text-xs" : "text-sm";

  return (
    <div className={cn("w-full", className)}>
      {label && (
        <label htmlFor={inputId} className="block mb-1.5 text-sm font-medium text-fg">
          {label}
        </label>
      )}

      <div
        className={cn(
          SHELL_BASE,
          error ? "border-danger" : "border-line",
          disabled && "opacity-50",
        )}
      >
        {isSearch && (
          <span
            aria-hidden="true"
            className="shrink-0 flex items-center ps-3 text-fg-muted"
          >
            <Search size={16} />
          </span>
        )}

        {form === "multiline" ? (
          <textarea
            {...shared}
            ref={setRefs as (node: HTMLTextAreaElement | null) => void}
            rows={rows}
            inputMode={inputMode}
            onChange={(e) => onChange(e.target.value)}
            className={cn(CONTROL_BASE, textSize, "px-3 py-2.5 min-h-[44px] resize-none")}
          />
        ) : (
          <input
            {...shared}
            ref={setRefs as (node: HTMLInputElement | null) => void}
            type={isPassword && !revealed ? "password" : isSearch ? "search" : "text"}
            inputMode={inputMode ?? (isSearch ? "search" : undefined)}
            enterKeyHint={isSearch ? "search" : undefined}
            onChange={(e) => onChange(e.target.value)}
            className={cn(
              CONTROL_BASE,
              textSize,
              "min-h-[44px]",
              // Die Lupe bringt links schon Abstand mit, das Kreuz rechts auch.
              isSearch ? "ps-2" : "ps-3",
              isPassword || showClear ? "pe-1" : "pe-3",
              // Der eingebaute Lösch-Knopf der Suche kommt vom Betriebssystem
              // (Systemfarbe, Systemgröße) — wir zeigen unseren eigenen.
              "[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none",
            )}
          />
        )}

        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            disabled={disabled}
            // Wechselnde Beschriftung statt `aria-pressed`: „Passwort verbergen"
            // sagt schon, dass es gerade sichtbar ist — beides zusammen läse sich
            // als „Passwort anzeigen, gedrückt". Der Fokus bleibt bewusst auf dem
            // Schalter (er verschwindet nicht), sonst wanderte er dem
            // Tastatur-Nutzer unter der Hand weg.
            aria-label={revealed ? t("common.hidePassword") : t("common.showPassword")}
            aria-controls={inputId}
            className={INNER_BUTTON}
          >
            {revealed ? (
              <EyeOff size={18} aria-hidden="true" />
            ) : (
              <Eye size={18} aria-hidden="true" />
            )}
          </button>
        )}

        {showClear && (
          <button
            type="button"
            onClick={clearSearch}
            aria-label={t("common.clearSearch")}
            aria-controls={inputId}
            className={INNER_BUTTON}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>

      {error ? (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 mt-1.5 text-xs text-danger">
          <AlertCircle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
          <span className="min-w-0">{error}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1.5 text-xs text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export default TextField;
