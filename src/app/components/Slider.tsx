import {
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/**
 * Slider — der „Regler" aus `0 App Module.md` 0.1.45: EIN Wert aus einer Spanne,
 * eingestellt durch Ziehen statt Tippen (Tempo-Deckel, Lautstärke, Anteile).
 *
 * Kein natives `<input type="range">`: dessen Spur und Griff sind nur über
 * browser-eigene Pseudo-Elemente zu gestalten, die auf jeder Engine anders
 * heißen — das Erscheinungsbild (0.1.2) schlüge je Plattform anders oder gar
 * nicht durch, und das 44-px-Touch-Ziel des Griffs wäre nicht erreichbar.
 * Darum Eigenbau mit `role="slider"`, wie beim Auswahl-Feld (0.1.32) und beim
 * Datums-/Uhrzeit-Feld (0.1.37).
 *
 * Abgrenzung: getippte Zahl → `NumberField` (0.1.31), Zeitspanne →
 * `DurationInput` (0.1.18), wenige Stufen → `ChoicePills` (0.1.15), An/Aus →
 * `Toggle` (0.1.4). Reine Anzeige „wie viel von wie viel" ist ein
 * Fortschrittsbalken (0.1.41) — der Balken berichtet, der Regler stellt ein.
 */

/** Beschriftung: entweder sichtbar (wird per `aria-labelledby` gebunden) oder als `ariaLabel`. */
type SliderLabelProps =
  | { label: string; ariaLabel?: string }
  | { label?: undefined; ariaLabel: string };

type SliderBaseProps = {
  value: number;
  min: number;
  max: number;
  /** Rasten-Weite. Vorgabe: ein Hundertstel der Spanne (nie stufenlos). */
  step?: number;
  /** Großer Schritt (Bild-auf/-ab). Vorgabe: ein Zehntel der Spanne. */
  pageStep?: number;
  /** Fortlaufend während des Zuges — damit der Wert-Text mitläuft. */
  onChange: (value: number) => void;
  /**
   * Einmal am Ende des Zuges (Maus/Finger losgelassen, Taste losgelassen,
   * Fokus weg). Alles, was gespeichert oder verschickt wird, hängt HIER dran —
   * nicht an `onChange`, sonst schreibt ein einziger Daumen-Zug hundertmal.
   */
  onCommit?: (value: number) => void;
  /**
   * Der Wert in Worten samt Einheit („2 MB pro Sekunde", „Unbegrenzt") —
   * Pflicht: die Reglerstellung allein ist keine Information (0.3). Steht
   * sichtbar daneben UND als `aria-valuetext` in der Sprachausgabe.
   */
  valueText: string;
  /** Kurze Beschriftung am Anfang der Spur, z.B. „langsam". */
  minLabel?: string;
  /** Kurze Beschriftung am Ende der Spur, z.B. „schnell". */
  maxLabel?: string;
  disabled?: boolean;
  className?: string;
};

export type SliderProps = SliderBaseProps & SliderLabelProps;

/** Nachkommastellen der Rasten-Weite — gegen Fließkomma-Reste beim Rasten. */
function decimalsOf(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  const exp = text.match(/e-(\d+)$/i);
  if (exp) return Math.min(10, Number(exp[1]));
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(10, text.length - dot - 1);
}

/** Auf die nächste Raste ziehen und in die Spanne klemmen. */
function snap(raw: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(raw)) return min;
  const clamped = Math.min(max, Math.max(min, raw));
  if (step <= 0) return clamped;
  const snapped = min + Math.round((clamped - min) / step) * step;
  const rounded = Number(snapped.toFixed(decimalsOf(step)));
  return Math.min(max, Math.max(min, rounded));
}

function isRtl(el: HTMLElement | null): boolean {
  if (!el) return false;
  return getComputedStyle(el).direction === "rtl";
}

export default function Slider({
  value,
  min,
  max,
  step,
  pageStep,
  onChange,
  onCommit,
  valueText,
  label,
  ariaLabel,
  minLabel,
  maxLabel,
  disabled,
  className,
}: SliderProps) {
  const labelId = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  // Offen = seit der letzten Meldung wurde noch nicht festgeschrieben.
  const pendingRef = useRef(false);
  // Der Zug läuft — als Ref, weil die Zeiger-Bewegungen schneller kommen können,
  // als React neu zeichnet; der State daneben trägt nur das Aussehen.
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  const span = max - min;
  const rasten = step && step > 0 ? step : span > 0 ? span / 100 : 1;
  const grosserSchritt = pageStep && pageStep > 0 ? pageStep : span > 0 ? span / 10 : rasten;
  const current = snap(value, min, max, rasten);
  const percent = span > 0 ? ((current - min) / span) * 100 : 0;

  const commit = useCallback(
    (next: number) => {
      if (!pendingRef.current) return;
      pendingRef.current = false;
      onCommit?.(next);
    },
    [onCommit],
  );

  // Nur eine echte Änderung macht ein Festschreiben nötig — ein Antippen ohne
  // Bewegung speichert also nichts.
  const apply = useCallback(
    (next: number) => {
      if (next === current) return;
      pendingRef.current = true;
      onChange(next);
    },
    [current, onChange],
  );

  /** Zeiger-Position → Wert. Gemessen wird die sichtbare Spur, nicht die Greif-Zeile. */
  const valueFromPointer = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track) return current;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return current;
      let ratio = (clientX - rect.left) / rect.width;
      if (isRtl(track)) ratio = 1 - ratio;
      return snap(min + ratio * span, min, max, rasten);
    },
    [current, max, min, rasten, span],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !e.isPrimary) return;
    e.preventDefault(); // kein Text-Markieren beim Ziehen …
    rowRef.current?.focus(); // … darum den Fokus selbst setzen
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    setDragging(true);
    // Antippen irgendwo auf der Spur springt dorthin (wie beim Audio-Scrubber).
    apply(valueFromPointer(e.clientX));
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || disabled) return;
    apply(valueFromPointer(e.clientX));
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    commit(valueFromPointer(e.clientX));
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    // Links/Rechts folgen der Leserichtung (spiegeln in RTL), Hoch/Runter nicht.
    const vor = isRtl(rowRef.current) ? "ArrowLeft" : "ArrowRight";
    const zurueck = isRtl(rowRef.current) ? "ArrowRight" : "ArrowLeft";
    let next: number | null = null;
    switch (e.key) {
      case vor:
      case "ArrowUp":
        next = current + rasten;
        break;
      case zurueck:
      case "ArrowDown":
        next = current - rasten;
        break;
      case "PageUp":
        next = current + grosserSchritt;
        break;
      case "PageDown":
        next = current - grosserSchritt;
        break;
      case "Home":
        next = min;
        break;
      case "End":
        next = max;
        break;
      default:
        return;
    }
    e.preventDefault();
    apply(snap(next, min, max, rasten));
  };

  // Festgeschrieben wird beim Loslassen der Taste, nicht bei jedem Anschlag —
  // sonst löst eine gehaltene Pfeiltaste dutzende Speicher-Vorgänge aus.
  const onKeyUp = () => commit(current);
  const onBlur = () => commit(current);

  const rowClasses = [
    "relative flex items-center min-h-[44px] px-2.5 rounded-lg touch-none select-none",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
    disabled ? "opacity-50 cursor-not-allowed" : dragging ? "cursor-grabbing" : "cursor-pointer",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  // Während des Zuges KEIN Übergang — ein nachlaufender Balken macht das Ziehen
  // träge. Beim Sprung per Tastatur/Antippen zieht er weich nach (die globale
  // Klemmung für „Animationen aus" greift, 0.3).
  const glide = dragging ? "" : "transition-[width,inset-inline-start]";

  return (
    <div>
      {(label || valueText) && (
        <div className="flex items-baseline justify-between gap-3">
          {label ? (
            <span id={labelId} className="text-sm text-fg">
              {label}
            </span>
          ) : (
            <span />
          )}
          {/* Für die Sprachausgabe steckt derselbe Text in `aria-valuetext` —
              hier stumm, damit er nicht doppelt vorgelesen wird. */}
          <span aria-hidden="true" className="text-sm text-fg-muted tabular-nums">
            {valueText}
          </span>
        </div>
      )}

      <div
        ref={rowRef}
        role="slider"
        tabIndex={0}
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={current}
        aria-valuetext={valueText}
        aria-orientation="horizontal"
        aria-disabled={disabled || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={onBlur}
        className={rowClasses}
      >
        {/* Sichtbare Spur — dünn; das Greif-Feld ist die 44-px-Zeile darum. */}
        <div ref={trackRef} className="relative h-1.5 w-full rounded-full bg-surface-2">
          <div
            className={`absolute inset-y-0 start-0 rounded-full bg-accent ${glide}`}
            style={{ width: `${percent}%` }}
          />
          <span
            className={`absolute top-1/2 size-5 rounded-full bg-accent -translate-x-1/2 -translate-y-1/2 rtl:translate-x-1/2 ${glide}`}
            style={{ insetInlineStart: `${percent}%` }}
          />
        </div>
      </div>

      {(minLabel || maxLabel) && (
        <div className="flex items-baseline justify-between gap-3 px-2.5 text-xs text-fg-muted">
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
    </div>
  );
}
