import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle, DialogClose } from "./ui/AppDialog";
import Button from "./Button";
import { cn } from "./ui/utils";
import LiveRegion from "./LiveRegion";
import { getMonthGrid, localDate, pickerStart, toDateStr, YEAR_PICKER_START, YEAR_PICKER_END, YEARS_PER_PAGE, yearPageStart } from "@/app/lib/calendar-grid";
import NumberField from "./NumberField";
import { createPortal } from "react-dom";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import { PageBar } from "./PageBar";

// Die beiden eigenen Auswähler des Eingabefelds (`0 App Module.md` 0.1.37).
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
  // `localDate`, not `new Date(y, …)`: the constructor turns the years 0..99 into 1900..1999.
  return localDate(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

function shiftMonths(d: Date, months: number): Date {
  const first = localDate(d.getFullYear(), d.getMonth() + months, 1);
  // Den Tag im neuen Monat halten, ohne über sein Ende zu laufen (31. → 28.).
  const lastDay = localDate(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return localDate(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), lastDay));
}

/** The same day in another year (29 February → 28 February where there is none). */
function withYear(d: Date, year: number): Date {
  const lastDay = localDate(year, d.getMonth() + 1, 0).getDate();
  return localDate(year, d.getMonth(), Math.min(d.getDate(), lastDay));
}

/** Prev/next/close in the sheet head: 44 px targets, quiet until hovered. */
const NAV_BUTTON_CLASS =
  "shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

interface DatePickerSheetProps {
  open: boolean;
  onClose: () => void;
  /** Aktueller Wert als `YYYY-MM-DD`, leer = keiner. */
  value: string;
  onPick: (value: string) => void;
  /** Name des Blattes für die Sprachausgabe. */
  ariaLabel: string;
  /**
   * Pick a month instead of a day (4927o, Alltag's Monat view): the sheet opens
   * on twelve month tiles of the shown year; ‹ › step a year, the year title
   * leads to the year view. The picked value is that month on the same day
   * (clamped to its end).
   */
  pickMonth?: boolean;
  /**
   * 5812as: show it as a page of its own (0.1.124) — Alltag's „Datum wählen".
   * Carries the one header's account menu (0.1.1).
   */
  page?: { onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void };
}

/** The twelve month names of a locale, long („Januar") or short („Jan."). */
function monthNames(locale: string, form: "long" | "short"): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { month: form });
  return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(2024, i, 15)));
}

/** Week rows the day grid always keeps room for (4927): the most a month needs. */
export const PICKER_WEEK_ROWS = 6;

/**
 * Monatsraster zum Auswählen eines Tages. Tastatur wie bei einem Kalender
 * erwartet: Pfeile ± 1 Tag / ± 1 Woche, Bild auf/ab ± 1 Monat, Pos1/Ende an den
 * Wochenrand, Eingabe/Leertaste wählt.
 */
export function DatePickerSheet({ open, onClose, value, onPick, ariaLabel, pickMonth = false, page }: DatePickerSheetProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const today = useMemo(() => new Date(), []);
  const todayStr = toDateStr(today);

  // Der Tag, der gerade den Fokus trägt (Roving-Tabindex): nur er ist
  // tabbar, alle anderen Zellen liegen auf -1.
  const [cursor, setCursor] = useState<Date>(() => pickerStart(value, today));
  const gridRef = useRef<HTMLDivElement>(null);
  // Year view (3300b): a tap on the month title chooses the year — paged in
  // twelves, or typed, for every year from 1 to 9999.
  const [mode, setMode] = useState<"days" | "years" | "months">(pickMonth ? "months" : "days");
  // Q806: the month tiles show the long names, and the short ones for all
  // twelve as soon as one long name would not fit its tile.
  const [shortMonths, setShortMonths] = useState(false);
  const monthTilesRef = useRef<HTMLDivElement>(null);
  const [yearBase, setYearBase] = useState(() => yearPageStart(cursor.getFullYear()));
  const [typedYear, setTypedYear] = useState<number | null>(null);
  const [typedYearError, setTypedYearError] = useState(false);
  // Erst nach einer Tastatur-Bewegung den Fokus nachziehen — sonst risse das
  // Öffnen den Fokus aus dem Blatt-Kopf.
  const moved = useRef(false);

  useEffect(() => {
    if (open) {
      setCursor(pickerStart(value, new Date()));
      moved.current = false;
      setMode(pickMonth ? "months" : "days");
      setTypedYear(null);
      setTypedYearError(false);
    }
  }, [open, value, pickMonth]);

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

  const openYears = () => {
    setYearBase(yearPageStart(cursor.getFullYear()));
    setTypedYear(null);
    setTypedYearError(false);
    setMode("years");
  };
  const chooseYear = (year: number) => {
    setCursor(withYear(cursor, year));
    setMode(pickMonth ? "months" : "days");
  };
  const longMonths = useMemo(() => monthNames(locale, "long"), [locale]);
  const months = useMemo(() => (shortMonths ? monthNames(locale, "short") : longMonths), [locale, shortMonths, longMonths]);
  // The long names are measured as unseen prints (`data-month-probe`, in the
  // selected tile's weight) against a tile's text width — layout widths
  // (`offsetWidth`/`clientWidth`), which the sheet's opening animation does
  // not scale; again whenever the tiles change width.
  useLayoutEffect(() => {
    const group = monthTilesRef.current;
    if (!open || mode !== "months" || !group) return;
    const measure = () => {
      const tile = group.querySelector<HTMLElement>("[data-month-name]");
      const probes = Array.from(group.querySelectorAll<HTMLElement>("[data-month-probe]"));
      if (!tile || tile.clientWidth === 0 || probes.length === 0) return;
      setShortMonths(probes.some((p) => p.offsetWidth > tile.clientWidth + 0.5));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(group);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [open, mode, longMonths]);
  const chooseMonth = (month: number) => {
    const year = cursor.getFullYear();
    const lastDay = localDate(year, month + 1, 0).getDate();
    pick(localDate(year, month, Math.min(cursor.getDate(), lastDay)));
  };
  const stepYear = (dir: -1 | 1) => {
    const year = cursor.getFullYear() + dir;
    if (year < YEAR_PICKER_START || year > YEAR_PICKER_END) return;
    setCursor(withYear(cursor, year));
  };
  const submitTypedYear = () => {
    if (typedYear === null || !Number.isInteger(typedYear) || typedYear < YEAR_PICKER_START || typedYear > YEAR_PICKER_END) {
      setTypedYearError(true);
      return;
    }
    chooseYear(typedYear);
  };
  const currentYear = today.getFullYear();

  const navCls = NAV_BUTTON_CLASS;

  const inner = (
    <>
      <div className="flex items-center gap-1 mb-3">
        <button
          type="button"
          onClick={() => (mode === "days" ? move(shiftMonths(cursor, -1)) : mode === "months" ? stepYear(-1) : setYearBase((b) => Math.max(YEAR_PICKER_START, b - YEARS_PER_PAGE)))}
          disabled={(mode === "years" && yearBase <= YEAR_PICKER_START) || (mode === "months" && cursor.getFullYear() <= YEAR_PICKER_START)}
          aria-label={mode === "days" ? t("common.previousMonth") : mode === "months" ? t("common.previousYear") : t("common.previousYears")}
          className={cn(navCls, "disabled:cursor-not-allowed disabled:hover:bg-transparent")}
        >
          <ChevronLeft size={20} aria-hidden="true" className="rtl-mirror" />
        </button>
        {/* Der Name des Blattes ist sein Zweck, nicht der gerade gezeigte Monat
            — sonst hieße derselbe Dialog jeden Monat anders. Der Monat steht
            sichtbar daneben und wird beim Blättern angesagt (`aria-live`). */}
        {!page && <DialogTitle className="sr-only">{ariaLabel}</DialogTitle>}
        {/* live-region-ok: the title swaps with the view the person picked; paging changes the text inside the standing one. */}
        {mode === "days" ? (
          // The month title is the door to the year view (3300b) — a real
          // button, so the year is reachable without paging month by month.
          <button
            type="button"
            onClick={openYears}
            aria-label={t("common.pickYearOf", { month: monthTitle(locale, cursor) })}
            className="flex-1 min-w-0 min-h-[44px] rounded-lg text-center text-base font-semibold text-fg truncate hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span aria-live="polite">{monthTitle(locale, cursor)}</span>
          </button>
        ) : mode === "months" ?
          // live-region-ok: the year title opens with the month view itself; paging changes the text inside the standing one.
          (
          // 4927o: the month picker's title is the year — the same door to the year view.
          <button
            type="button"
            onClick={openYears}
            aria-label={t("common.pickYearOf", { month: String(cursor.getFullYear()) })}
            className="flex-1 min-w-0 min-h-[44px] rounded-lg text-center text-base font-semibold text-fg truncate hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span aria-live="polite">{cursor.getFullYear()}</span>
          </button>
          // live-region-ok: the year range opens with the year view itself; paging changes the text inside it.
        ) : (
          <div aria-live="polite" className="flex-1 min-w-0 text-center text-base font-semibold text-fg truncate">
            {yearBase} – {Math.min(YEAR_PICKER_END, yearBase + YEARS_PER_PAGE - 1)}
          </div>
        )}
        <button
          type="button"
          onClick={() => (mode === "days" ? move(shiftMonths(cursor, 1)) : mode === "months" ? stepYear(1) : setYearBase((b) => Math.min(YEAR_PICKER_END - YEARS_PER_PAGE + 1, b + YEARS_PER_PAGE)))}
          disabled={(mode === "years" && yearBase + YEARS_PER_PAGE > YEAR_PICKER_END) || (mode === "months" && cursor.getFullYear() >= YEAR_PICKER_END)}
          aria-label={mode === "days" ? t("common.nextMonth") : mode === "months" ? t("common.nextYear") : t("common.nextYears")}
          className={cn(navCls, "disabled:cursor-not-allowed disabled:hover:bg-transparent")}
        >
          <ChevronRight size={20} aria-hidden="true" className="rtl-mirror" />
        </button>
        {/* 5812as: on the page, back closes — no X. */}
        {!page && (
          <DialogClose asChild>
            <button
              type="button"
              aria-label={t("common.close")}
              className={navCls}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </DialogClose>
        )}
      </div>

      {mode === "months" ? (
        <div>
          <div ref={monthTilesRef} className="relative grid grid-cols-4 gap-1.5" role="group" aria-label={t("common.pickMonth")}>
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden invisible pointer-events-none">
              {longMonths.map((name) => (
                <span key={name} data-month-probe="" className="absolute start-0 top-0 whitespace-nowrap text-sm font-semibold">{name}</span>
              ))}
            </div>
            {months.map((name, m) => {
              const selected = m === cursor.getMonth();
              const isThisMonth = m === today.getMonth() && cursor.getFullYear() === currentYear;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => chooseMonth(m)}
                  aria-pressed={selected}
                  aria-current={isThisMonth ? "date" : undefined}
                  className={cn(
                    "min-h-[44px] min-w-0 px-1 rounded-lg text-sm transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    selected
                      ? "bg-accent text-accent-fg font-semibold"
                      : isThisMonth
                        ? "bg-accent-soft text-accent font-semibold ring-1 ring-accent"
                        : "bg-surface-2 text-fg hover:bg-fg/10",
                  )}
                >
                  <span data-month-name="" className="block truncate">{name}</span>
                </button>
              );
            })}
          </div>
          {!page && (
          <div className="mt-3">
            <Button variant="secondary" size="sm" block onClick={() => pick(new Date())}>
              {t("common.today")}
            </Button>
          </div>
          )}
        </div>
      ) : mode === "years" ? (
        <div>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t("common.pickYear")}>
            {Array.from({ length: YEARS_PER_PAGE }, (_, i) => yearBase + i)
              .filter((y) => y <= YEAR_PICKER_END)
              .map((y) => {
                const selected = y === cursor.getFullYear();
                const isThisYear = y === currentYear;
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => chooseYear(y)}
                    aria-pressed={selected}
                    aria-current={isThisYear ? "date" : undefined}
                    className={cn(
                      "min-h-[44px] rounded-lg text-sm transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                      selected
                        ? "bg-accent text-accent-fg font-semibold"
                        : isThisYear
                          ? "bg-accent-soft text-accent font-semibold ring-1 ring-accent"
                          : "bg-surface-2 text-fg hover:bg-fg/10",
                    )}
                  >
                    {y}
                  </button>
                );
              })}
          </div>
          <p className="mt-3 mb-1.5 text-xs font-semibold text-fg-muted">{t("common.typeYear")}</p>
          <div className="flex items-start gap-2">
            <NumberField
              value={typedYear}
              onChange={(v) => { setTypedYear(v); setTypedYearError(false); }}
              ariaLabel={t("common.typeYear")}
              placeholder={t("common.typeYearPlaceholder")}
              min={YEAR_PICKER_START}
              max={YEAR_PICKER_END}
              maxLength={4}
              className="flex-1 min-w-0"
            />
            <Button size="md" onClick={submitTypedYear}>
              {t("common.typeYearGo")}
            </Button>
          </div>
          <LiveRegion tone="assertive">
            {typedYearError && (
              <p className="mt-1.5 text-xs text-danger">
                {t("common.typeYearError", { min: YEAR_PICKER_START, max: YEAR_PICKER_END })}
              </p>
            )}
          </LiveRegion>
        </div>
      ) : (
      <>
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
        {/* Always six week rows (4927, Q797): a 4- or 5-week month keeps empty
            rows below, so the arrows above stand still from month to month. */}
        {Array.from({ length: Math.max(0, PICKER_WEEK_ROWS - grid.length) }, (_, i) => (
          <div key={`pad-${i}`} aria-hidden="true" data-picker-pad="" className="min-h-[44px]" />
        ))}
      </div>

      {!page && (
      <div className="mt-3">
        <Button variant="secondary" size="sm" block onClick={() => pick(new Date())}>
          {t("common.today")}
        </Button>
      </div>
      )}
      </>
      )}
    </>
  );
  // 5812as (0 App Module 0.1.124): as Alltag's „Datum wählen" the picker is a
  // page — the one header with its name (back closes), the heading „Tag
  // wählen" (Monat wählen / Jahr wählen in those views) over one card with the
  // month row and the grid, „Heute" the main action in the bottom bar.
  if (page) {
    if (!open) return null;
    return createPortal(
      <div className="inset-visible z-40 flex flex-col bg-background text-fg font-sans safe-edges" data-date-page="">
        <AppHeader title={ariaLabel} onBack={onClose} onOpenProfile={page.onOpenProfile} onOpenQRCode={page.onOpenQRCode} onOpenSettings={page.onOpenSettings} onOpenHelp={page.onOpenHelp} />
        <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <section className="max-w-lg mx-auto">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">
              {mode === "years" ? t("common.pickYear") : mode === "months" ? t("common.pickMonth") : t("common.pickDay")}
            </h3>
            <div className="bg-surface rounded-2xl border border-line p-3">{inner}</div>
          </section>
        </div>
        <PageBar>
          <Button block className="font-bold" onClick={() => pick(new Date())}>
            {t("common.today")}
          </Button>
        </PageBar>
      </div>,
      document.body,
    );
  }
  return (
    <AdaptiveSheet open={open} onClose={onClose} size="sm" padding="compact" ariaLabel={ariaLabel}>
      {inner}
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
