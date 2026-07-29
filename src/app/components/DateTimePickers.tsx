import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AdaptiveSheet, DialogTitle, DialogClose } from "./ui/AppDialog";
import Button from "./Button";
import { cn } from "./ui/utils";
import { getMonthGrid, parseDate, toDateStr } from "@/app/lib/calendar-grid";

// Die beiden eigenen Auswähler des Eingabefelds (`0 App Modul.md` 0.1.37).
// Sie ersetzen die Auswähler, die `<input type="date">`/`type="time"` vom
// Betriebssystem hochfahren — die tragen Systemfarben und Systemschrift und
// reagieren nicht auf das Erscheinungsbild.
//
// Gefäß ist der kanonische `AdaptiveSheet` (0.1.8): auf dem Handy ein Blatt von
// unten, ab `sm:` eine zentrierte Karte — samt Fokus-Falle, Esc und Klick
// daneben. Das Monatsraster kommt aus derselben Quelle wie die Kalender-Ansicht
// (`calendar-grid.ts`, Montag als erste Spalte), damit beide dieselben Tage in
// denselben Wochen zeigen.
//
// Beschriftungen (Monatsname, Wochentag-Kürzel, vorgelesenes Volldatum) kommen
// aus `Intl.DateTimeFormat` statt aus eigenen Wortlisten: das ist für alle 27
// Sprachen richtig, ohne 27 Listen zu pflegen.

/** Lokaler Monatsname + Jahr, z.B. „März 2026". */
function monthTitle(locale: string, d: Date): string {
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(d);
}

/** Die sieben Wochentag-Kürzel, Montag zuerst (wie das Raster). */
function weekdayShortNames(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
  // 2024-01-01 war ein Montag — dieser Anker macht die Reihenfolge unabhängig
  // vom heutigen Wochentag.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)));
}

/** Volles Datum zum Vorlesen, z.B. „Freitag, 13. März 2026". */
function fullDateLabel(locale: string, d: Date): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

/** Tag verschieben, ohne den Monat von Hand zu rechnen (DST-sicher). */
function shiftDays(d: Date, days: number): Date {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

function shiftMonths(d: Date, months: number): Date {
  const next = new Date(d.getFullYear(), d.getMonth(), 1);
  next.setMonth(next.getMonth() + months);
  // Den Tag im neuen Monat halten, ohne über sein Ende zu laufen (31. → 28.).
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(d.getDate(), lastDay));
  return next;
}

interface DatePickerSheetProps {
  open: boolean;
  onClose: () => void;
  /** Aktueller Wert als `YYYY-MM-DD`, leer = keiner. */
  value: string;
  onPick: (value: string) => void;
  /** Name des Blattes für die Sprachausgabe. */
  ariaLabel: string;
}

/**
 * Monatsraster zum Auswählen eines Tages. Tastatur wie bei einem Kalender
 * erwartet: Pfeile ± 1 Tag / ± 1 Woche, Bild auf/ab ± 1 Monat, Pos1/Ende an den
 * Wochenrand, Eingabe/Leertaste wählt.
 */
export function DatePickerSheet({ open, onClose, value, onPick, ariaLabel }: DatePickerSheetProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const today = useMemo(() => new Date(), []);
  const todayStr = toDateStr(today);

  // Der Tag, der gerade den Fokus trägt (Roving-Tabindex): nur er ist
  // tabbar, alle anderen Zellen liegen auf -1.
  const [cursor, setCursor] = useState<Date>(() => (value ? parseDate(value) : today));
  const gridRef = useRef<HTMLDivElement>(null);
  // Erst nach einer Tastatur-Bewegung den Fokus nachziehen — sonst risse das
  // Öffnen den Fokus aus dem Blatt-Kopf.
  const moved = useRef(false);

  useEffect(() => {
    if (open) {
      setCursor(value ? parseDate(value) : new Date());
      moved.current = false;
    }
  }, [open, value]);

  useEffect(() => {
    if (!open || !moved.current) return;
    const cell = gridRef.current?.querySelector<HTMLButtonElement>(
      `[data-date="${toDateStr(cursor)}"]`,
    );
    cell?.focus();
  }, [cursor, open]);

  const move = useCallback((next: Date) => {
    moved.current = true;
    setCursor(next);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const key = e.key;
    // In Rechts-nach-links-Sprachen zeigen die Pfeiltasten spiegelverkehrt.
    const rtl = document.documentElement.dir === "rtl";
    let next: Date | null = null;
    if (key === "ArrowLeft") next = shiftDays(cursor, rtl ? 1 : -1);
    else if (key === "ArrowRight") next = shiftDays(cursor, rtl ? -1 : 1);
    else if (key === "ArrowUp") next = shiftDays(cursor, -7);
    else if (key === "ArrowDown") next = shiftDays(cursor, 7);
    else if (key === "PageUp") next = shiftMonths(cursor, -1);
    else if (key === "PageDown") next = shiftMonths(cursor, 1);
    else if (key === "Home") next = shiftDays(cursor, -((cursor.getDay() + 6) % 7));
    else if (key === "End") next = shiftDays(cursor, 6 - ((cursor.getDay() + 6) % 7));
    if (!next) return;
    e.preventDefault();
    move(next);
  };

  const grid = useMemo(
    () => getMonthGrid(cursor.getFullYear(), cursor.getMonth()),
    [cursor],
  );
  const weekdays = useMemo(() => weekdayShortNames(locale), [locale]);

  const pick = (d: Date) => {
    onPick(toDateStr(d));
    onClose();
  };

  return (
    <AdaptiveSheet open={open} onClose={onClose} size="sm" padding="compact" ariaLabel={ariaLabel}>
      <div className="flex items-center gap-1 mb-3">
        <button
          type="button"
          onClick={() => move(shiftMonths(cursor, -1))}
          aria-label={t("common.previousMonth")}
          className="shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ChevronLeft size={20} aria-hidden="true" className="rtl-mirror" />
        </button>
        {/* Der Name des Blattes ist sein Zweck, nicht der gerade gezeigte Monat
            — sonst hieße derselbe Dialog jeden Monat anders. Der Monat steht
            sichtbar daneben und wird beim Blättern angesagt (`aria-live`). */}
        <DialogTitle className="sr-only">{ariaLabel}</DialogTitle>
        <div
          aria-live="polite"
          className="flex-1 min-w-0 text-center text-base font-semibold text-fg truncate"
        >
          {monthTitle(locale, cursor)}
        </div>
        <button
          type="button"
          onClick={() => move(shiftMonths(cursor, 1))}
          aria-label={t("common.nextMonth")}
          className="shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ChevronRight size={20} aria-hidden="true" className="rtl-mirror" />
        </button>
        <DialogClose asChild>
          <button
            type="button"
            aria-label={t("common.close")}
            className="shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </DialogClose>
      </div>

      <div className="grid grid-cols-7 mb-1" aria-hidden="true">
        {weekdays.map((wd) => (
          <div key={wd} className="text-center text-xs font-semibold text-fg-muted py-1">
            {wd}
          </div>
        ))}
      </div>

      <div ref={gridRef} role="grid" aria-label={monthTitle(locale, cursor)} onKeyDown={onKeyDown}>
        {grid.map((row, ri) => (
          <div key={ri} role="row" className="grid grid-cols-7">
            {row.map((cell, ci) => {
              if (!cell) return <div key={ci} role="gridcell" />;
              const ds = toDateStr(cell);
              const selected = ds === value;
              const isToday = ds === todayStr;
              const focused = ds === toDateStr(cursor);
              return (
                <div key={ci} role="gridcell" aria-selected={selected}>
                  <button
                    type="button"
                    data-date={ds}
                    tabIndex={focused ? 0 : -1}
                    onClick={() => pick(cell)}
                    aria-label={fullDateLabel(locale, cell)}
                    aria-current={isToday ? "date" : undefined}
                    className={cn(
                      "w-full min-h-[44px] rounded-lg text-sm transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                      selected
                        ? "bg-accent text-accent-fg font-semibold"
                        : isToday
                          ? "bg-accent-soft text-accent font-semibold ring-1 ring-accent"
                          : "text-fg hover:bg-surface-2",
                    )}
                  >
                    {cell.getDate()}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mt-3">
        <Button variant="secondary" size="sm" block onClick={() => pick(new Date())}>
          {t("common.today")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

interface TimePickerSheetProps {
  open: boolean;
  onClose: () => void;
  /** Aktueller Wert als `HH:MM` (24 Stunden), leer = keiner. */
  value: string;
  onPick: (value: string) => void;
  /** Schrittweite der Minuten-Spalte. Default 5. */
  minuteStep?: number;
  ariaLabel: string;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Stunden- und Minuten-Spalte. Jede Wahl wirkt sofort auf den Wert (kein
 * „Übernehmen"-Knopf — 0.1.8: ein Blatt, dessen Änderungen schon im Inhalt
 * bestätigt sind, bekommt keinen Fuß-Knopf). Die Spalten sind Auswahl-Listen:
 * Auf/Ab wandert, Pos1/Ende springt ans Ende, Eingabe/Leertaste wählt.
 */
export function TimePickerSheet({
  open,
  onClose,
  value,
  onPick,
  minuteStep = 5,
  ariaLabel,
}: TimePickerSheetProps) {
  const { t } = useTranslation();
  const [rawHour, rawMinute] = value.split(":");
  const hour = /^\d{1,2}$/.test(rawHour ?? "") ? Number(rawHour) : null;
  const minute = /^\d{1,2}$/.test(rawMinute ?? "") ? Number(rawMinute) : null;

  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);
  const minutes = useMemo(
    () => Array.from({ length: Math.ceil(60 / minuteStep) }, (_, i) => i * minuteStep),
    [minuteStep],
  );

  const setHour = (h: number) => onPick(`${pad2(h)}:${pad2(minute ?? 0)}`);
  const setMinute = (m: number) => onPick(`${pad2(hour ?? 0)}:${pad2(m)}`);

  return (
    <AdaptiveSheet open={open} onClose={onClose} size="sm" padding="compact" ariaLabel={ariaLabel}>
      <div className="flex items-center gap-2 mb-3">
        <DialogTitle className="flex-1 min-w-0 text-base font-semibold text-fg truncate">
          {ariaLabel}
        </DialogTitle>
        <DialogClose asChild>
          <button
            type="button"
            aria-label={t("common.close")}
            className="shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </DialogClose>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <TimeColumn
          label={t("common.hours")}
          values={hours}
          selected={hour}
          onSelect={setHour}
        />
        <TimeColumn
          label={t("common.minutes")}
          values={minutes}
          selected={minute}
          onSelect={setMinute}
        />
      </div>
    </AdaptiveSheet>
  );
}

/** Eine Auswahl-Spalte (Stunden oder Minuten) mit Roving-Tabindex. */
function TimeColumn({
  label,
  values,
  selected,
  onSelect,
}: {
  label: string;
  values: number[];
  selected: number | null;
  onSelect: (value: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0);
  const moved = useRef(false);

  // Die getroffene Wahl in Sicht rücken — sonst steht eine 24er-Spalte immer
  // oben bei „00", auch wenn „21" gewählt ist. Bewusst über `scrollTop` der
  // Spalte statt `scrollIntoView`: das zöge auch das Blatt und die Seite mit.
  useEffect(() => {
    const idx = selected === null ? -1 : values.indexOf(selected);
    if (idx < 0) return;
    setCursor(idx);
    const list = listRef.current;
    const item = list?.querySelector<HTMLButtonElement>(`[data-idx="${idx}"]`);
    if (list && item) list.scrollTop = item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2;
    // Nur beim Öffnen/Wertwechsel, nicht bei jeder Tastatur-Bewegung.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  useEffect(() => {
    if (!moved.current) return;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-idx="${cursor}"]`)?.focus();
  }, [cursor]);

  const move = (idx: number) => {
    moved.current = true;
    setCursor(Math.max(0, Math.min(values.length - 1, idx)));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") move(cursor + 1);
    else if (e.key === "ArrowUp") move(cursor - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(values.length - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-fg-muted">{label}</p>
      <div
        ref={listRef}
        role="listbox"
        aria-label={label}
        onKeyDown={onKeyDown}
        // `relative`, damit `offsetTop` der Einträge auf diese Spalte zählt.
        className="relative max-h-64 overflow-y-auto rounded-xl border border-line bg-surface p-1"
      >
        {values.map((v, idx) => {
          const isSelected = v === selected;
          return (
            <button
              key={v}
              type="button"
              role="option"
              aria-selected={isSelected}
              data-idx={idx}
              tabIndex={idx === cursor ? 0 : -1}
              onClick={() => {
                moved.current = false;
                onSelect(v);
              }}
              className={cn(
                "w-full min-h-[44px] rounded-lg text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                isSelected
                  ? "bg-accent text-accent-fg font-semibold"
                  : "text-fg hover:bg-surface-2",
              )}
            >
              {pad2(v)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
