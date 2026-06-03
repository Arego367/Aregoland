import type { ElementType, ReactNode } from "react";
import { cn } from "./ui/utils";

export interface TabOption<V extends string> {
  value: V;
  label: ReactNode;
  // ElementType<any>, damit auch Lucides ForwardRefExoticComponent durchgeht
  // (LucideProps ist weiter als das hier gerenderte size/className-Set).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: ElementType<any>;
  /** Optional Test-ID/Aria-Hint pro Tab. */
  ariaLabel?: string;
}

interface TabsProps<V extends string> {
  value: V;
  onChange: (v: V) => void;
  options: TabOption<V>[];
  /** Aria-Label fuer das gesamte Tab-List-Element (sonst weglassen, wenn ein sichtbares Label in der Naehe existiert). */
  ariaLabel?: string;
  /** Container-Klasse (Margins). */
  className?: string;
}

/**
 * Aregoland-Tab-Wechsler. Aufgabe 1356: vier Eigenbauten (AddContactScreen,
 * QRCodeScreen, CloudScreen, PrivacyTab) zusammengelegt. Container mit
 * `bg-gray-800/60`, aktiver Tab `bg-blue-600`, jede Pille mindestens 44 px hoch
 * (EAA-Touch-Ziel).
 *
 * Tastatur: ArrowLeft/Right wechselt den Tab (roving tabindex, ARIA
 * Tabs-Pattern), Tab steigt aus dem Tab-Strip raus zum Panel. Pflicht-Aria:
 * `role="tablist"` am Container, `role="tab"` + `aria-selected` an den
 * Pillen.
 */
export default function Tabs<V extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: TabsProps<V>) {
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));

  const handleKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    const n = options.length;
    const next = (activeIndex + dir + n) % n;
    onChange(options[next].value);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKey}
      className={cn("flex gap-1 bg-gray-800/60 rounded-xl p-1", className)}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt.ariaLabel}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex-1 inline-flex items-center justify-center gap-2",
              "min-h-[44px] px-3 text-sm font-semibold rounded-lg",
              "transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              active
                ? "bg-blue-600 text-white shadow-lg shadow-blue-600/25"
                : "text-gray-400 hover:text-white hover:bg-white/5",
            )}
          >
            {Icon && <Icon size={16} aria-hidden="true" />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
