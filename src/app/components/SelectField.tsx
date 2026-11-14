import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "./ui/utils";
import { MENU_ITEM_BASE, MenuSurface, menuContentClass, useMenuClose, useMenuTrigger } from "./ui/menu";
import { type Align } from "./ui/overlay";

// Das kanonische Feld zum Auswählen EINER Möglichkeit aus VIELEN
// (`0 App Module.md` 0.1.32). Löst das rohe `<select>` ab — die Liste, die das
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
  /**
   * Short form in the closed field when the list writes the value out (3693:
   * the duration reads „01:30" in a narrow row, „1 Stunde 30 Minuten" in the
   * list). The list and the screen reader keep `label`.
   */
  fieldLabel?: string;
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
  /** Sichtbare Beschriftung über dem Feld — dieselbe wie am Eingabefeld (0.1.37), per `<label htmlFor>` verbunden. */
  label?: string;
  /** Screenreader-Name — Pflicht, wenn weder `label` noch eine Beschriftung per `ariaLabelledBy` hängt. */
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
  align?: Align;
  /**
   * 4894 (card 0.1.119, „Wartet auf …"): a search line at the top of the opened
   * list; the list shortens while typing. `noMatch` says the empty result.
   */
  search?: { placeholder: string; noMatch: (query: string) => string };
}

/** Das geschlossene Feld — Fläche, Rand, Rundung, Höhe und Fokus-Ring aus den Rollen. */
const TRIGGER_BASE =
  "inline-flex items-center gap-2 w-full min-h-[44px] px-3 rounded-xl bg-surface border border-line-strong text-fg text-start transition-colors hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed data-[state=open]:border-accent";

/** Eine Möglichkeit in der aufgeklappten Liste. */
function SelectItem<V extends string | number>({
  option,
  checked,
  onPick,
}: {
  option: SelectOption<V>;
  checked: boolean;
  onPick: (value: V) => void;
}) {
  const close = useMenuClose();
  const disabled = !!option.disabled;

  return (
    <div
      role="menuitemradio"
      tabIndex={-1}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      data-state={checked ? "checked" : "unchecked"}
      data-disabled={disabled ? "" : undefined}
      onClick={() => {
        if (disabled) return;
        onPick(option.value);
        close();
      }}
      className={cn(
        MENU_ITEM_BASE,
        "text-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg",
        "data-[state=checked]:text-accent data-[state=checked]:data-[highlighted]:text-accent-fg",
        disabled &&
          "opacity-50 cursor-not-allowed data-[highlighted]:bg-transparent data-[highlighted]:text-fg-muted",
      )}
    >
      {option.icon && (
        <span aria-hidden="true" className="shrink-0 flex items-center">
          {option.icon}
        </span>
      )}
      <span className="font-medium flex-1 min-w-0">{option.label}</span>
      {checked && (
        <span className="shrink-0">
          <Check size={16} aria-hidden="true" />
        </span>
      )}
    </div>
  );
}

export default function SelectField<V extends string | number>({
  value,
  onChange,
  options,
  label,
  ariaLabel,
  ariaLabelledBy,
  id,
  placeholder,
  disabled,
  size = "md",
  className,
  align = "start",
  search,
}: SelectFieldProps<V>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  // The list opens with the search line under the finger; it starts empty each time.
  useEffect(() => {
    if (!open || !search) return;
    setQuery("");
    const id = requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [open, search]);
  const needle = query.trim().toLocaleLowerCase();
  const shown = search && needle ? options.filter((o) => o.label.toLocaleLowerCase().includes(needle)) : options;
  // Mit der Tastatur geöffnet steht die aktuelle Wahl unter dem Finger, mit der
  // Maus zunächst gar nichts (0.1.32).
  const [autoFocus, setAutoFocus] = useState<"surface" | "checked">("surface");
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const fallbackId = useId();
  const triggerId = id ?? fallbackId;
  const selected = options.find((o) => o.value === value) ?? null;

  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => {
    setAutoFocus("surface");
    setOpen((current) => !current);
  }, []);
  const triggerEvents = useMenuTrigger(toggle, disabled);
  const pick = useCallback(
    (next: V) => {
      onChange(next);
    },
    [onChange],
  );

  let lastGroup: string | undefined;

  return (
    <>
      {label && (
        <label htmlFor={triggerId} className="block mb-1.5 text-sm font-medium text-fg">
          {label}
        </label>
      )}
      <button
        ref={setAnchor}
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-labelledby={ariaLabelledBy}
        aria-haspopup="menu"
        aria-expanded={open}
        data-state={open ? "open" : "closed"}
        onPointerDown={triggerEvents.onPointerDown}
        onClick={triggerEvents.onClick}
        onKeyDown={(event) => {
          if (disabled || !["Enter", " ", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          setAutoFocus("checked");
          setOpen(true);
        }}
        className={cn(TRIGGER_BASE, size === "sm" ? "text-xs" : "text-sm", className)}
      >
        {/* `ariaLabel` is content, not aria-label: a popup button loses an
            attribute name on Android (3636). The shown value is hidden then,
            so the name stays the label alone, as with aria-label. */}
        {ariaLabel && <span className="sr-only">{ariaLabel}</span>}
        {selected?.icon && (
          <span aria-hidden="true" className="shrink-0 flex items-center text-fg-muted">
            {selected.icon}
          </span>
        )}
        <span aria-hidden={ariaLabel ? true : undefined} className={cn("flex-1 min-w-0 truncate", !selected && "text-fg-muted")}>
          {selected ? (selected.fieldLabel ?? selected.label) : (placeholder ?? "")}
        </span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-fg-muted" />
      </button>

      <MenuSurface
        anchor={anchor}
        open={open}
        onClose={close}
        align={align}
        side="bottom"
        sideOffset={4}
        autoFocus={autoFocus}
        // A locked option is not there to pick, so it is not there to reach
        // either — it carries no reason anyone has to hear (0.1.32).
        lockedItems="skipped"
        labelledBy={triggerId}
        // Mindestbreite = Breite des Feldes (statt der 220 px des Menüs), damit
        // ein schmales Feld in einer dichten Zeile die Liste nicht aufbläht.
        // Die Variable setzt `useAnchoredPosition`; ausgeschrieben, weil Tailwind
        // seine Klassen aus dem Quelltext liest und ein zusammengesetzter Name
        // dort nicht vorkäme.
        className={cn(menuContentClass(), "min-w-[var(--app-menu-anchor-width)]")}
      >
        {search && (
          <div className="p-2 border-b border-line">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={search.placeholder}
              aria-label={search.placeholder}
              enterKeyHint="search"
              // Typing belongs to the line, not to the menu's letter jump;
              // arrow down, Tab and Esc still move on through the menu.
              onKeyDown={(e) => {
                if (!["ArrowDown", "Tab", "Escape"].includes(e.key)) e.stopPropagation();
              }}
              className="w-full min-h-[44px] px-3 rounded-xl bg-surface border border-line-strong text-sm text-fg placeholder:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </div>
        )}
        {search && shown.length === 0 && (
          <p className="px-3 py-2.5 text-sm text-fg-muted">{search.noMatch(query.trim())}</p>
        )}
        <div role="group">
          {shown.map((opt) => {
            const groupHead: ReactNode =
              opt.group && opt.group !== lastGroup ? (
                <div className="px-3 pt-2.5 pb-1 text-xs font-semibold text-fg-muted uppercase tracking-wider">
                  {opt.group}
                </div>
              ) : null;
            lastGroup = opt.group;

            return (
              <Fragment key={String(opt.value)}>
                {groupHead}
                <SelectItem option={opt} checked={opt.value === value} onPick={pick} />
              </Fragment>
            );
          })}
        </div>
      </MenuSurface>
    </>
  );
}
