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
  /**
   * Nur Symbole (4111, nur mit `compact`): jeder Reiter zeigt sein Symbol, der
   * Name ist allein der vorgelesene Name (`aria-label`). Für eine Werkzeug-
   * Leiste, in der die Wörter keinen Platz haben (0.1.35); jede Option braucht
   * dann ein `icon` und einen Text als `label`.
   */
  symbolsOnly?: boolean;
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
  symbolsOnly = false,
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
        // `flex-wrap` (7295): at large text a tab whose word no longer fits beside
        // the others goes to the next line and fills it.
        "flex flex-wrap gap-1 bg-surface rounded-xl",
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
        const nurSymbol = symbolsOnly && !!Icon;
        const inhalt = nurSymbol ? (
          <Icon size={18} aria-hidden="true" />
        ) : (
          <>
            {Icon && <Icon size={16} aria-hidden="true" />}
            <span>{opt.label}</span>
          </>
        );
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt.ariaLabel ?? (nurSymbol && typeof opt.label === "string" ? opt.label : undefined)}
            tabIndex={active ? 0 : -1}
            onClick={() => wechsleZu(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-2",
              // Die 44 px sind in BEIDEN Formen die TREFFERflaeche (0.3).
              // Schmal traegt der Knopf sie unsichtbar: `-my-2` nimmt der Zeile
              // 16 px Hoehe wieder ab, sodass die Leiste so flach BAUT wie die
              // Bedienteile neben ihr — getroffen wird trotzdem auf 44 px.
              // Die sichtbare Pille sitzt dann im `<span>` darin.
              "min-h-[44px] text-sm font-semibold",
              // `min-w-[44px]` ist im schmalen Fall PFLICHT, nicht Zierde: die
              // Breite kommt dort allein aus der Beschriftung, und ein
              // einzelnes Zeichen ergaebe sonst einen 19 px breiten Reiter.
              // Mit den Kalender-Woertern fiel das nicht auf — „Tage" ist
              // zufaellig breit genug. Voll regelt `flex-1` die Breite.
              schmal ? "-my-2 min-w-[44px]" : "flex-1 px-3 rounded-lg",
              "transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              schmal
                ? "rounded-md"
                : active
                  ? "bg-accent text-accent-fg shadow-lg shadow-accent/30"
                  : "text-fg-muted hover:text-fg hover:bg-fg/5",
            )}
          >
            {schmal ? (
              // Sichtbare Flaeche NUR hier: waagerecht `px-1` (die Untergrenze
              // aus 0.1.35, damit auch das kuerzeste Wort seine 44 px Breite
              // haelt), senkrecht knapp — den leeren Raum gibt die Leiste her,
              // nicht die Schrift und nicht das Tap-Ziel.
              <span
                className={cn(
                  "inline-flex items-center justify-center gap-2 px-1 rounded-md w-full",
                  // Das Symbol (18 px) ist niedriger als eine Textzeile — `py-1`
                  // hält die Pille so hoch wie die Wort-Form.
                  nurSymbol ? "py-1" : "py-0.5",
                  active
                    ? "bg-accent text-accent-fg"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                {inhalt}
              </span>
            ) : (
              inhalt
            )}
          </button>
        );
      })}
    </div>
  );
}
