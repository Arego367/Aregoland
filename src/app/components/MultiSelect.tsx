import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import Toggle from "./Toggle";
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
  /**
   * Sammel-Schalter „alle / keine" über der Gruppe — nur setzen, wo die Menge
   * lang genug ist, dass er etwas spart (0.1.38). Nutzt den `indeterminate`-
   * Zustand des `Toggle` (0.1.4): teilweise gewählt = Knopf mittig, der genaue
   * Stand steht als Text darunter (`summary`), nicht im Knopf.
   */
  selectAll?: boolean;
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
  selectAll,
  className,
}: MultiSelectProps<V>) {
  const { t } = useTranslation();
  const pick = (v: V) => onChange(toggled(value, v, !!requireOne));

  // Der Sammel-Schalter greift nur, was der Nutzer auch einzeln umschalten
  // könnte: gesperrte Einträge bleiben, wie sie sind — weder reißt „alle" sie
  // an noch räumt „keine" sie weg.
  const selectable = options.filter((o) => !o.disabled).map((o) => o.value);
  const keptLocked = value.filter((v) => !selectable.includes(v));
  const allChosen = selectable.length > 0 && selectable.every((v) => value.includes(v));
  const someChosen = !allChosen && value.length > 0;

  const toggleAll = () => {
    if (!allChosen) {
      onChange([...keptLocked, ...selectable]);
      return;
    }
    // „keine": bei `requireOne` bleibt einer stehen, sonst stünde die Gruppe
    // leer da — genau das verbietet der Prop.
    const cleared = keptLocked;
    if (requireOne && cleared.length === 0 && selectable.length > 0) {
      onChange([selectable[0]]);
      return;
    }
    onChange(cleared);
  };

  return (
    <div className={className}>
      {selectAll && (
        <div className="flex items-center gap-3 mb-2">
          <div className="flex-1 min-w-0">
            <p className="text-sm text-fg">{t("common.selectAll")}</p>
            {/* Der genaue Stand gehört sichtbar neben den Schalter, nicht in
                ihn hinein (0.1.4) — „teilweise" ist an der mittigen Knopf-
                Position allein nicht ablesbar. */}
            {summary && <p className="text-xs text-fg-muted">{summary}</p>}
          </div>
          <Toggle
            checked={allChosen}
            indeterminate={someChosen}
            onChange={toggleAll}
            aria-label={t("common.selectAll")}
          />
        </div>
      )}
      <div
        role="group"
        aria-label={ariaLabel}
        // Pillen-Reihe: EINE Zeile, die die Breite füllt (0.1.15/0.1.38). Vorher
        // `flex-wrap` mit inhaltsbreiten Pillen — auf schmalen Schirmen rutschte
        // der letzte Tag in eine zweite Zeile, auf breiten blieb rechts ein Loch.
        //
        // Der Abstand ist knapper als in der Liste (`gap-1` statt `gap-1.5`),
        // damit die Menge länger einzeilig bleibt: sieben Pillen brauchen mit
        // dem 44-px-Tap-Ziel 7 x 44 + 6 x Abstand. Bei 6 px sind das 344 px und
        // die Reihe reisst schon auf einem 375-px-Handy; bei 4 px sind es 332 px
        // und sie hält bis hinunter zu 366 px Fensterbreite.
        className={form === "pills" ? "flex gap-1" : "flex flex-col gap-1"}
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
                  // `flex-1` = alle Pillen gleich breit und die Reihe füllt aus,
                  // wie bei den Auswahl-Pillen (0.1.15) und der Reiter-Leiste
                  // (0.1.35). `min-w-[44px]` bleibt die harte Untergrenze fürs
                  // Tap-Ziel: passt die Menge damit nicht mehr in eine Zeile,
                  // ist es die Liste mit Häkchen und nicht eine zweite Zeile.
                  "flex-1 inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2 rounded-lg text-xs font-medium transition-all",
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
      {/* Ohne Sammel-Schalter steht der Stand unter der Gruppe; mit ihm steht er
          schon oben als seine Erklärzeile — zweimal wäre er nur Lärm. */}
      {summary && !selectAll && <p className="mt-1.5 text-xs text-fg-muted">{summary}</p>}
    </div>
  );
}
