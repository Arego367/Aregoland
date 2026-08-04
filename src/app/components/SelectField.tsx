import { Fragment, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { cn } from "./ui/utils";
import { MENU_ITEM_BASE, menuContentClass } from "./AppMenu";

// Das kanonische Feld zum Auswählen EINER Möglichkeit aus VIELEN
// (`0 App Modul.md` 0.1.32). Löst das rohe `<select>` ab — die Liste, die das
// Betriebssystem selbst hochfährt: sie sieht auf jedem Gerät anders aus, trägt
// Systemfarben und -schrift und reagiert nicht auf das Erscheinungsbild.
//
// Aussehen komplett aus den Theme-Rollen (0.1.2): Fläche `bg-surface`, Rand
// `border-line-strong` (Rand-Rolle für Bedienelemente, WCAG 1.4.11: das
// geschlossene Feld ist nur an seinem Kasten als Feld erkennbar — die
// aufgeklappte Liste ist eine Menü-Fläche und bleibt bei `border-line`),
// Schrift `text-fg`/`text-fg-muted`, Fokus-Ring in der
// Akzent-Rolle. Die aufgeklappte Liste nutzt denselben Look wie das Menü
// (0.1.33) — sie IST der Menü-Baustein, nur mit Auswahl-Semantik
// (`menuitemradio` + Haken am ausgewählten Eintrag). Damit erbt das Feld auch
// die Tastatur-Bedienung (Pfeile, Pos1/Ende, Anfangsbuchstaben-Sprung, Esc)
// und das Umklappen nach oben, wenn unten kein Platz ist.
//
// Wann was: 2–4 kurze Möglichkeiten → `ChoicePills` (0.1.15); wenige mit
// Erklärtext/Symbol → `RadioCardGroup` (0.1.16); VIELE → dieses Feld.

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
  /** Fertiges Symbol vor der Beschriftung (z.B. `<Clock size={16} />`) — steht auch im geschlossenen Feld. */
  icon?: ReactNode;
  disabled?: boolean;
  /** Gruppen-Überschrift (wie das frühere `<optgroup>`). Gleiche Nachbarn werden zusammengefasst. */
  group?: string;
}

interface SelectFieldProps<V extends string | number> {
  /** Aktuell gewählter Wert; `null` zeigt den Platzhalter. */
  value: V | null;
  onChange: (value: V) => void;
  options: SelectOption<V>[];
  /** Screenreader-Name — Pflicht, wenn keine sichtbare Beschriftung per `ariaLabelledBy` hängt. */
  ariaLabel?: string;
  /** Id der sichtbaren Beschriftung (statt `ariaLabel`). */
  ariaLabelledBy?: string;
  /** Feste Id des Feldes (für eine sichtbare `<label htmlFor>`). */
  id?: string;
  /** Text bei leerer Auswahl. */
  placeholder?: string;
  disabled?: boolean;
  /** `sm` = kleinere Schrift für dichte Zeilen. Höhe bleibt in beiden Fällen ≥ 44 px (EAA). */
  size?: "sm" | "md";
  /** Zusatz-Klassen des Feldes (Breite, Fluss). */
  className?: string;
  align?: "start" | "center" | "end";
}

/** Das geschlossene Feld — Fläche, Rand, Rundung, Höhe und Fokus-Ring aus den Rollen. */
const TRIGGER_BASE =
  "inline-flex items-center gap-2 w-full min-h-[44px] px-3 rounded-xl bg-surface border border-line-strong text-fg text-start transition-colors hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed data-[state=open]:border-accent";

export default function SelectField<V extends string | number>({
  value,
  onChange,
  options,
  ariaLabel,
  ariaLabelledBy,
  id,
  placeholder,
  disabled,
  size = "md",
  className,
  align = "start",
}: SelectFieldProps<V>) {
  const selected = options.find((o) => o.value === value) ?? null;

  // Radix arbeitet mit Text-Werten; die echte (auch numerische) Möglichkeit
  // kommt über die Options-Liste zurück, damit der Aufrufer keinen
  // `Number(...)`-Umweg und keinen Typ-Zwang mehr braucht.
  const handleValue = (raw: string) => {
    const opt = options.find((o) => String(o.value) === raw);
    if (opt && !opt.disabled) onChange(opt.value);
  };

  let lastGroup: string | undefined;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          className={cn(TRIGGER_BASE, size === "sm" ? "text-xs" : "text-sm", className)}
        >
          {selected?.icon && (
            <span aria-hidden="true" className="shrink-0 flex items-center text-fg-muted">
              {selected.icon}
            </span>
          )}
          <span className={cn("flex-1 min-w-0 truncate", !selected && "text-fg-muted")}>
            {selected ? selected.label : placeholder ?? ""}
          </span>
          <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          collisionPadding={12}
          // Mindestbreite = Breite des Feldes (statt der 220 px des Menüs), damit
          // ein schmales Feld in einer dichten Zeile die Liste nicht aufbläht.
          className={cn(
            menuContentClass("dropdown"),
            "min-w-[var(--radix-dropdown-menu-trigger-width)]",
          )}
        >
          <DropdownMenu.RadioGroup value={value === null ? "" : String(value)} onValueChange={handleValue}>
            {options.map((opt) => {
              const groupHead: ReactNode =
                opt.group && opt.group !== lastGroup ? (
                  <DropdownMenu.Label className="px-3 pt-2.5 pb-1 text-xs font-semibold text-fg-muted uppercase tracking-wider">
                    {opt.group}
                  </DropdownMenu.Label>
                ) : null;
              lastGroup = opt.group;

              return (
                <Fragment key={String(opt.value)}>
                  {groupHead}
                  <DropdownMenu.RadioItem
                    value={String(opt.value)}
                    disabled={opt.disabled}
                    className={cn(
                      MENU_ITEM_BASE,
                      "text-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg",
                      "data-[state=checked]:text-accent data-[state=checked]:data-[highlighted]:text-accent-fg",
                      opt.disabled &&
                        "opacity-50 cursor-not-allowed data-[highlighted]:bg-transparent data-[highlighted]:text-fg-muted",
                    )}
                  >
                    {opt.icon && (
                      <span aria-hidden="true" className="shrink-0 flex items-center">
                        {opt.icon}
                      </span>
                    )}
                    <span className="font-medium flex-1 min-w-0">{opt.label}</span>
                    <DropdownMenu.ItemIndicator className="shrink-0">
                      <Check size={16} aria-hidden="true" />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                </Fragment>
              );
            })}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
