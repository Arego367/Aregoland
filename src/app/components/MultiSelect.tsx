import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Toggle from "./Toggle";
import { cn } from "./ui/utils";

// Was eine Pillen-Reihe an Platz braucht: je Pille die 44-px-Untergrenze des
// Tap-Ziels (0.3) plus der knappe Abstand dazwischen. Reine Rechnung aus der
// ZAHL der Eintraege — sie haengt nicht von der gerade gezeigten Form ab, und
// genau darum kann sich der Rueckfall unten nicht aufschaukeln (0.1.38).
const PILLE_MIN_PX = 44;
const PILLEN_ABSTAND_PX = 4;

/** Platz, den `n` Pillen einzeilig brauchen (Rechnung aus 0.1.15). */
export function pillenBreite(n: number): number {
  if (n <= 0) return 0;
  return n * PILLE_MIN_PX + (n - 1) * PILLEN_ABSTAND_PX;
}

// Mehrfachauswahl (`0 App Module.md` 0.1.38) — für MEHRERE aus einer festen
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
  /** List form only: a second line under the label (e.g. the kind of an entry, 5186). */
  description?: string;
  /** List form only: a short value before the check box (e.g. a date, 5186). */
  trailing?: string;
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
  form: gewuenschteForm = "pills",
  summary,
  requireOne,
  selectAll,
  className,
}: MultiSelectProps<V>) {
  const { t } = useTranslation();
  const pick = (v: V) => onChange(toggled(value, v, !!requireOne));

  // GEMESSEN WIRD DER BEHAELTER, nicht die gerenderte Reihe (0.1.38): die
  // Huelle ist genauso breit, egal welche Form gerade drinsteht — die Messung
  // kann die Form also nicht beeinflussen, die sie gerade bestimmt hat.
  const huelleRef = useRef<HTMLDivElement>(null);
  const [behaelterBreite, setBehaelterBreite] = useState<number | null>(null);

  // Erste Messung VOR dem Zeichnen, damit nicht kurz die falsche Form aufblitzt.
  useLayoutEffect(() => {
    const el = huelleRef.current;
    if (el) setBehaelterBreite(el.getBoundingClientRect().width);
  }, []);

  useEffect(() => {
    const el = huelleRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const beobachter = new ResizeObserver((eintraege) => {
      for (const e of eintraege) setBehaelterBreite(e.contentRect.width);
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);

  // Passt die Pillen-Reihe nicht, schaltet der Baustein SELBST auf die Liste um
  // (0.1.38) — umbrechen und scrollen sind aus (0.1.15), unter 44 px darf keine
  // Pille (0.3), also bleibt nur die andere Form. Der Aufrufer misst nichts.
  // Solange noch nicht gemessen ist (`null`), bleibt es bei der Wunsch-Form.
  const gebraucht = pillenBreite(options.length);
  const form =
    gewuenschteForm === "pills" && behaelterBreite !== null && behaelterBreite < gebraucht
      ? "list"
      : gewuenschteForm;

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
    <div ref={huelleRef} className={className}>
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
        //
        // 7295: once the words no longer fit side by side (large text), the row
        // wraps and every line is filled; while they fit it stays one line.
        className={form === "pills" ? "flex flex-wrap gap-1" : "flex flex-col gap-1"}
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
                disabled={disabled}
                onClick={() => pick(opt.value)}
                className={cn(
                  // `flex-1` = alle Pillen gleich breit und die Reihe füllt aus,
                  // wie bei den Auswahl-Pillen (0.1.15) und der Reiter-Leiste
                  // (0.1.35). Die 44 px Breite fürs Tap-Ziel kommen aus
                  // `min-w-[28px]` am Wort plus Polster; so bleibt das Wort die
                  // Untergrenze des Knopfs und läuft nie über seinen Rand (7295).
                  "flex-1 inline-flex items-center justify-center min-h-[44px] px-[8px] rounded-lg text-xs font-medium transition-all",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                  // Bewusst nicht voll-deckend: eine Reihe mit fünf aktiven
                  // Pillen würde sonst schreien (0.1.38).
                  active
                    ? "bg-accent-soft text-accent ring-1 ring-accent"
                    : "bg-surface-2 text-fg-muted border-line-strong hover:border-fg-muted active:border-fg disabled:hover:border-line-strong",
                  disabled && !locked && "opacity-50 cursor-not-allowed",
                  locked && "cursor-not-allowed",
                )}
              >
                {/* The full name as content, not aria-label: Android drops an
                    attribute name on a toggle button (3636). */}
                {opt.shortLabel ? (
                  <>
                    <span className="sr-only">{opt.label}</span>
                    <span aria-hidden="true" className="min-w-[28px]">{opt.shortLabel}</span>
                  </>
                ) : <span className="min-w-[28px]">{opt.label}</span>}
              </button>
            );
          }

          // A row with a second line or a value (5186): name, line below, the
          // value before the box — still one row that ticks as a whole.
          const rich = opt.description !== undefined || opt.trailing !== undefined;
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
                "w-full flex items-center min-h-[44px] px-3 rounded-lg text-sm transition-colors text-start",
                rich ? "gap-3 py-2" : "gap-2",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                active ? (rich ? "bg-accent-soft" : "bg-accent-soft text-accent") : rich ? "hover:bg-surface-2" : "text-fg-muted hover:bg-surface-2",
                disabled && !locked && "opacity-50 cursor-not-allowed",
                locked && "cursor-not-allowed",
              )}
            >
              {rich ? (
                <>
                  <span className="flex-1 min-w-0">
                    <span className={cn("block text-sm", active ? "text-accent" : "text-fg")}>{opt.label}</span>
                    {opt.description !== undefined && <span className="block text-xs text-fg-muted">{opt.description}</span>}
                  </span>
                  {opt.trailing !== undefined && <span className="tabular-nums text-xs text-fg-muted">{opt.trailing}</span>}
                </>
              ) : (
                <span className="flex-1 min-w-0 truncate">{opt.label}</span>
              )}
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
