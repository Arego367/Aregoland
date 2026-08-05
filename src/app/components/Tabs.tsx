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

/**
 * Zwei Formen, beide hier definiert (0.1.35):
 *
 * * `full` (Vorgabe) — die Leiste hat eine EIGENE Zeile und teilt sie in gleich
 *   breite Reiter (`flex-1`). So steht sie ueber dem Inhalt, den sie umschaltet.
 * * `compact` — der Umschalter sitzt in einer Werkzeug-Leiste NEBEN anderen
 *   Bedienteilen (Datums-Navigation, Suchfeld). Dann ist er so breit wie seine
 *   Beschriftungen, nicht wie der Bildschirm: kein `flex-1`, knapperer
 *   Innenabstand.
 *
 * Was sich zwischen den Formen NICHT aendert: 44 px Tap-Ziel, `text-sm`, die
 * Reiter-Rollen und die Pfeiltasten-Bedienung. Knapper wird der Abstand — nie
 * die Schrift und nie das Tap-Ziel.
 */
export type TabsSize = "full" | "compact";

interface TabsProps<V extends string> {
  value: V;
  onChange: (v: V) => void;
  options: TabOption<V>[];
  /** Aria-Label fuer das gesamte Tab-List-Element (sonst weglassen, wenn ein sichtbares Label in der Naehe existiert). */
  ariaLabel?: string;
  /** Form der Leiste (0.1.35). Vorgabe `full`. */
  size?: TabsSize;
  /** Container-Klasse (Margins). */
  className?: string;
}

/**
 * Aregoland-Tab-Wechsler. Aufgabe 1356: vier Eigenbauten (AddContactScreen,
 * QRCodeScreen, CloudScreen, PrivacyTab) zusammengelegt. Container mit
 * `bg-surface`, aktiver Tab `bg-accent`, jede Pille mindestens 44 px hoch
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
  size = "full",
  className,
}: TabsProps<V>) {
  const schmal = size === "compact";
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));

  // Ein Tipp auf den schon aktiven Reiter meldet NICHTS (0.1.35). Sonst liegt
  // bei jedem Aufrufer dieselbe geladene Waffe: im Kalender hat genau dieser
  // Aufruf zweimal eine zweite Bedeutung erzeugt — erst klappte der zweite Tipp
  // die Ansichts-Einstellungen auf, nach dem Umbau klappte er sie zu. Die Regel
  // „ein Reiter wechselt die Ansicht, sonst nichts" setzt darum der Baustein
  // durch, statt sie jedem Handler als Merksatz zu ueberlassen.
  const wechsleZu = (v: V) => {
    if (v === value) return;
    onChange(v);
  };

  const handleKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    const n = options.length;
    const next = (activeIndex + dir + n) % n;
    wechsleZu(options[next].value);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKey}
      className={cn(
        "flex gap-1 bg-surface rounded-xl",
        // Schmal sitzt die Leiste neben anderen Bedienteilen und darf die Zeile
        // nicht fuellen: `inline-flex` haelt sie auf Inhaltsbreite, sonst
        // streckte ein Flex-Elternteil sie wieder auf die volle Breite.
        schmal ? "inline-flex p-0.5" : "p-1",
        className,
      )}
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
            onClick={() => wechsleZu(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-2",
              // Voll: gleich breite Reiter ueber die Zeile. Schmal: so breit wie
              // die Beschriftung. Hoehe und Schriftgroesse bleiben in BEIDEN
              // Formen gleich — geknappt wird nur der Innenabstand (0.1.35).
              schmal ? "px-1" : "flex-1 px-3",
              "min-h-[44px] text-sm font-semibold rounded-lg",
              "transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              active
                ? "bg-accent text-accent-fg shadow-lg shadow-accent/30"
                : "text-fg-muted hover:text-fg hover:bg-fg/5",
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
