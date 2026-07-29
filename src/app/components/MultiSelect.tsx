import { Check } from "lucide-react";
import { cn } from "./ui/utils";

// Mehrfachauswahl (`0 App Modul.md` 0.1.38) — für MEHRERE aus einer festen
// Menge: Wochentage einer Wiederholung, Filter, Rechte, angehakte Mitglieder.
// Ersetzt die rohen `type="checkbox"`-Kästchen und die pro Seite neu gebauten
// Wochentag-Knopfreihen.
//
// Abgrenzung: genau EINE aus wenigen → `ChoicePills` (0.1.15); genau EINE aus
// vielen → Auswahl-Feld (0.1.32); an/aus für EINE Sache → `Toggle` (0.1.4).

export interface MultiSelectOption<V extends string | number> {
  value: V;
  label: string;
  /** Kurzform für die Pillen-Reihe (z.B. „Mo"), Vollform bleibt der vorgelesene Name. */
  shortLabel?: string;
  disabled?: boolean;
}

interface MultiSelectProps<V extends string | number> {
  options: MultiSelectOption<V>[];
  /** Die aktuell gewählten Werte. */
  value: V[];
  onChange: (value: V[]) => void;
  /** Screenreader-Name der Gruppe (Pflicht). */
  ariaLabel: string;
  /**
   * `pills` = kurze Menge (Faustregel bis 8, kurze Beschriftung, z.B. Mo–So).
   * `list` = längere Menge, eine Zeile je Eintrag mit Häkchen rechts.
   */
  form?: "pills" | "list";
  /**
   * Stand als TEXT neben der Gruppe („3 von 7 Tagen") — Farbe allein trägt nie
   * die Bedeutung (0.3). Der Aufrufer formuliert ihn, weil nur er die Einheit
   * kennt (Tage/Mitglieder/Rechte).
   */
  summary?: string;
  /**
   * Mindestens eine Wahl muss stehen bleiben (z.B. „mindestens ein Wochentag").
   * Der letzte gesetzte Eintrag lässt sich dann nicht abwählen.
   */
  requireOne?: boolean;
  className?: string;
}

/** Eine Pille bzw. Zeile umschalten — respektiert `requireOne`. */
function toggled<V extends string | number>(value: V[], v: V, requireOne: boolean): V[] {
  if (!value.includes(v)) return [...value, v];
  if (requireOne && value.length === 1) return value;
  return value.filter((x) => x !== v);
}

export default function MultiSelect<V extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  form = "pills",
  summary,
  requireOne,
  className,
}: MultiSelectProps<V>) {
  const pick = (v: V) => onChange(toggled(value, v, !!requireOne));

  return (
    <div className={className}>
      <div
        role="group"
        aria-label={ariaLabel}
        className={form === "pills" ? "flex flex-wrap gap-1.5" : "flex flex-col gap-1"}
      >
        {options.map((opt) => {
          const active = value.includes(opt.value);
          // Zuletzt gesetzter Eintrag bei `requireOne`: bleibt sichtbar gewählt,
          // ist aber nicht abwählbar — sonst stünde die Gruppe leer da.
          const locked = !!requireOne && active && value.length === 1;
          const disabled = !!opt.disabled || locked;

          if (form === "pills") {
            return (
              <button
                key={String(opt.value)}
                type="button"
                aria-pressed={active}
                aria-label={opt.shortLabel ? opt.label : undefined}
                disabled={disabled}
                onClick={() => pick(opt.value)}
                className={cn(
                  "inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-lg text-xs font-medium transition-all",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                  // Bewusst nicht voll-deckend: eine Reihe mit fünf aktiven
                  // Pillen würde sonst schreien (0.1.38).
                  active
                    ? "bg-accent-soft text-accent ring-1 ring-accent"
                    : "bg-surface-2 text-fg-muted hover:brightness-110",
                  disabled && !locked && "opacity-50 cursor-not-allowed",
                  locked && "cursor-not-allowed",
                )}
              >
                {opt.shortLabel ?? opt.label}
              </button>
            );
          }

          return (
            <button
              key={String(opt.value)}
              type="button"
              role="checkbox"
              aria-checked={active}
              disabled={disabled}
              onClick={() => pick(opt.value)}
              // Die GANZE Zeile klickt, nicht nur das Häkchen (0.1.38).
              className={cn(
                "w-full flex items-center gap-2 min-h-[44px] px-3 rounded-lg text-sm transition-colors text-start",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                active ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-surface-2",
                disabled && !locked && "opacity-50 cursor-not-allowed",
                locked && "cursor-not-allowed",
              )}
            >
              <span className="flex-1 min-w-0 truncate">{opt.label}</span>
              <span
                aria-hidden="true"
                className={cn(
                  "w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center",
                  active ? "bg-accent border-accent text-accent-fg" : "border-line",
                )}
              >
                {active && <Check size={10} />}
              </span>
            </button>
          );
        })}
      </div>
      {summary && <p className="mt-1.5 text-xs text-fg-muted">{summary}</p>}
    </div>
  );
}
