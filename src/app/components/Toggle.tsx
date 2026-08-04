import type { ButtonHTMLAttributes } from "react";

/**
 * Aufgabe 434c: Die früheren Töne (blue/green/pink/amber/teal) sind weg — „an"
 * ist jetzt überall die EINE Akzent-Rolle (Farb-System, Abschnitt B). Der Prop
 * bleibt als optionaler No-Op bestehen, damit Bestands-Aufrufer
 * (`tone="green"` …) ohne Anfassen weiterkompilieren; die Seiten-Migration
 * (Schritt d) entfernt ihn an den Aufruf-Stellen.
 *
 * @deprecated Ton hat keine Wirkung mehr — „an" = Akzent.
 */
export type ToggleTone = "blue" | "green" | "pink" | "amber" | "teal";

interface ToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onChange: (next: boolean) => void;
  /**
   * Teilweise-Zustand (Sammel-/Master-Schalter): weder ganz an noch ganz aus.
   * Der Knopf sitzt mittig, die Spur zeigt einen gedämpften Akzent. `checked`
   * bleibt maßgeblich fürs Umschalten (aus Teilweise → einschalten). Der genaue
   * Stand („N von M") gehört sichtbar in die Erklärzeile daneben.
   */
  indeterminate?: boolean;
  /** @deprecated ohne Wirkung — „an" ist immer die Akzent-Rolle. */
  tone?: ToggleTone;
}

// „An" = Akzent-Rolle, „aus" = feste neutrale Schalter-Spur (theme-unabhängig,
// damit der weiße Knopf in beiden Themes kontrastiert).
const TRACK_ON = "bg-accent";
const TRACK_OFF = "bg-toggle-off";
const KNOB =
  "absolute top-1 start-1 bg-white w-4 h-4 rounded-full transition-transform";

/**
 * Visuelle Toggle-Spur (44×24). Aufgabe 1338: separat exportiert, damit
 * Pattern wie „klickbare Card mit Switch rechts" (CloudSettingsTab,
 * AppLockTab) den Schalter optisch einbetten koennen, ohne einen Button im
 * Button zu verschachteln. Hat **keine** eigene ARIA — die liefert der
 * umschliessende Button.
 */
export function ToggleTrack({
  checked,
  disabled,
}: {
  checked: boolean;
  /** @deprecated ohne Wirkung. */
  tone?: ToggleTone;
  disabled?: boolean;
}) {
  const trackClasses = [
    // `inline-block` ist Pflicht, nicht Geschmack: ein `<span>` ist von Haus aus
    // inline, und an einem inline-Element wirken Breite und Höhe NICHT. Ohne das
    // hat die Spur gar keine Fläche (0 × 0), und ihr Knopf — der darin absolut
    // sitzt — rutscht heraus und liegt lose über dem Text daneben.
    //
    // Warum das lange niemandem auffiel: sitzt die Spur DIREKT in einer
    // Flex-Reihe, macht der Browser sie als Flex-Kind selbst zum Block, und
    // alles sieht richtig aus. Erst wo noch ein `<span>` dazwischenliegt (die
    // Reihe blockt dann nur diesen), schlägt es durch — gefunden am privaten
    // Schalter im Termin-Editor.
    "relative inline-block w-11 h-6 rounded-full transition-colors shrink-0",
    checked ? TRACK_ON : TRACK_OFF,
    disabled ? "opacity-50" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span aria-hidden="true" className={trackClasses}>
      <span
        className={`${KNOB} ${checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0"}`}
      />
    </span>
  );
}

/**
 * Standard-Toggle der App: 44×24 px (w-11 h-6). Eine Quelle der Wahrheit fuer
 * alle An/Aus-Schalter in Settings, Wetter-View, Privacy etc.
 */
export default function Toggle({
  checked,
  onChange,
  indeterminate,
  // tone wird ignoriert (deprecated) — destrukturiert, damit es nicht in ...rest
  // auf das DOM-Element durchschlägt.
  tone: _tone,
  disabled,
  className,
  ...rest
}: ToggleProps) {
  // EAA (Aufgabe 574o): Tap-Ziel ≥ 44×44 px. Der Button ist ein transparenter
  // Trefferbereich (min 44×44), die sichtbare Spur bleibt 44×24 als inneres
  // `<span>`. `-my-[10px]` zieht die zusätzliche Höhe aus dem Layout-Fluss, damit
  // der Fußabdruck wie zuvor 24 px hoch bleibt (kein Verschieben bestehender Rows).
  const wrapperClasses = [
    "group inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-[10px] shrink-0",
    "focus:outline-none",
    disabled ? "cursor-not-allowed" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const trackClasses = [
    // `inline-block` ist Pflicht, nicht Geschmack: ein `<span>` ist von Haus aus
    // inline, und an einem inline-Element wirken Breite und Höhe NICHT. Ohne das
    // hat die Spur gar keine Fläche (0 × 0), und ihr Knopf — der darin absolut
    // sitzt — rutscht heraus und liegt lose über dem Text daneben.
    //
    // Warum das lange niemandem auffiel: sitzt die Spur DIREKT in einer
    // Flex-Reihe, macht der Browser sie als Flex-Kind selbst zum Block, und
    // alles sieht richtig aus. Erst wo noch ein `<span>` dazwischenliegt (die
    // Reihe blockt dann nur diesen), schlägt es durch — gefunden am privaten
    // Schalter im Termin-Editor.
    "relative inline-block w-11 h-6 rounded-full transition-colors shrink-0",
    "group-focus-visible:ring-2 group-focus-visible:ring-accent",
    // Teilweise: volle Akzent-Spur (weißer Knopf behält 3:1-Kontrast, WCAG 1.4.11),
    // der Teilweise-Zustand liest sich über die mittige Knopf-Position + Erklärzeile.
    indeterminate || checked ? TRACK_ON : TRACK_OFF,
    disabled ? "opacity-50" : "",
  ]
    .filter(Boolean)
    .join(" ");

  // Knopf-Position: an = rechts, aus = links, teilweise = mittig.
  const knobPos = indeterminate
    ? "translate-x-[10px]"
    : checked
      ? "translate-x-5 rtl:-translate-x-5"
      : "translate-x-0";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={wrapperClasses}
      {...rest}
    >
      <span aria-hidden="true" className={trackClasses}>
        <span className={`${KNOB} ${knobPos}`} />
      </span>
    </button>
  );
}
