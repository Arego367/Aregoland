import type { ReactNode } from "react";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";

// The settings-page group (4936p Menschen, 4937l App Einstellungen; card 0.1.5
// Structure A): a group head (the MenuGroup pattern, 0.1) and ONE card whose
// rows are split by divide-y — no accordion, no section tiles, no explanation
// sentences, no card inside a card. `aside` stands at the end of the head line
// (e.g. „Zurücksetzen"). `id` lets a gear scroll straight to the group (4947f).
export function Group({ id, title, aside, hint, children }: { id?: string; title: string; aside?: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <section id={id} className={id ? "max-w-full scroll-mt-4" : "max-w-full"}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 px-2 mb-2">
        <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider min-w-0">{title}</h3>
        {aside}
      </div>
      <SettingsCard padding="none" className="divide-y divide-line">{children}</SettingsCard>
      {hint && <p className="text-xs text-fg-muted px-2 mt-2">{hint}</p>}
    </section>
  );
}

/** A row with its label on top and the choice below. `labelId` lets a field name itself by the label. */
export function Row({ label, labelId, children }: { label: string; labelId?: string; children: ReactNode }) {
  return (
    <div className="p-3 space-y-2">
      <p id={labelId} className="text-sm font-medium text-fg">{label}</p>
      {children}
    </div>
  );
}

/** A row with its label and a switch on the right; the label names the switch. */
export function SwitchRow({ label, checked, onChange, disabled, children }: { label: string; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className="p-3 space-y-2">
      <div className={`flex items-center justify-between gap-4 ${disabled ? "opacity-60" : ""}`}>
        <p className="text-sm font-medium text-fg">{label}</p>
        <Toggle checked={checked} onChange={onChange} disabled={disabled} aria-label={label} />
      </div>
      {children}
    </div>
  );
}
