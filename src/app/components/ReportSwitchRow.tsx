/**
 * One switch row of the report window, its settings page and „Meldung
 * ergänzen" (3384, card 0.1.104): an icon tile, the title only — the
 * explaining lines live in the manual (3384ab) — and the switch.
 *
 * `shrink-0` is not taste: the window's scroll column is a flex column, and
 * without it the row was squeezed below its content, its text running over
 * the border into the next field (3384v, 390×844).
 */
import type { ReactNode } from "react";
import { ToggleTrack } from "@/app/components/Toggle";

export default function ReportSwitchRow({ on, onToggle, icon, tone, label, disabled }: {
  on: boolean;
  onToggle: () => void;
  icon: ReactNode;
  tone: "warning" | "danger" | "accent";
  label: string;
  disabled?: boolean;
}) {
  const tile = tone === "warning" ? "bg-warning-soft text-warning" : tone === "danger" ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      className="shrink-0 w-full flex items-center gap-3 min-h-[56px] px-3 py-2 rounded-xl border border-line bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed"
    >
      <span className={`shrink-0 w-9 h-9 rounded-lg ${tile} flex items-center justify-center`} aria-hidden="true">{icon}</span>
      <span className="flex-1 min-w-0 text-sm font-semibold text-fg">{label}</span>
      <ToggleTrack checked={on} disabled={disabled} />
    </button>
  );
}
