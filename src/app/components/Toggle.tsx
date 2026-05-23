import type { ButtonHTMLAttributes } from "react";

export type ToggleTone = "blue" | "green" | "pink";

interface ToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onChange: (next: boolean) => void;
  tone?: ToggleTone;
}

const TRACK_ON: Record<ToggleTone, string> = {
  blue: "bg-blue-600",
  green: "bg-green-600",
  pink: "bg-pink-500",
};

const RING: Record<ToggleTone, string> = {
  blue: "focus-visible:ring-blue-500",
  green: "focus-visible:ring-green-500",
  pink: "focus-visible:ring-pink-500",
};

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
        className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}
