import type { ButtonHTMLAttributes } from "react";

export type ToggleTone = "blue" | "green" | "pink" | "amber" | "teal";

interface ToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onChange: (next: boolean) => void;
  tone?: ToggleTone;
}

const TRACK_ON: Record<ToggleTone, string> = {
  blue: "bg-blue-600",
  green: "bg-green-600",
  pink: "bg-pink-500",
  amber: "bg-amber-500",
  teal: "bg-teal-500",
};

const RING: Record<ToggleTone, string> = {
  blue: "focus-visible:ring-blue-500",
  green: "focus-visible:ring-green-500",
  pink: "focus-visible:ring-pink-500",
  amber: "focus-visible:ring-amber-500",
  teal: "focus-visible:ring-teal-500",
};

/**
 * Visuelle Toggle-Spur (44×24). Aufgabe 1338: separat exportiert, damit
 * Pattern wie „klickbare Card mit Switch rechts" (CloudSettingsTab,
 * AppLockTab) den Schalter optisch einbetten koennen, ohne einen Button im
 * Button zu verschachteln. Hat **keine** eigene ARIA — die liefert der
 * umschliessende Button.
 */
export function ToggleTrack({
  checked,
  tone = "blue",
  disabled,
}: {
  checked: boolean;
  tone?: ToggleTone;
  disabled?: boolean;
}) {
  const trackClasses = [
    "relative w-11 h-6 rounded-full transition-colors shrink-0",
    checked ? TRACK_ON[tone] : "bg-gray-600",
    disabled ? "opacity-50" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span aria-hidden="true" className={trackClasses}>
      <span
        className={`absolute top-1 start-1 bg-white w-4 h-4 rounded-full transition-transform ${
          checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0"
        }`}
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
  tone = "blue",
  disabled,
  className,
  ...rest
}: ToggleProps) {
  const classes = [
    "relative w-11 h-6 rounded-full transition-colors shrink-0",
    "focus-visible:outline-none focus-visible:ring-2",
    RING[tone],
    checked ? TRACK_ON[tone] : "bg-gray-600",
    disabled ? "opacity-50 cursor-not-allowed" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={classes}
      {...rest}
    >
      <span
        aria-hidden="true"
        className={`absolute top-1 start-1 bg-white w-4 h-4 rounded-full transition-transform ${
          checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}
