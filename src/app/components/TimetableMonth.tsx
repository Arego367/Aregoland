// „Ferien und Termine" im Gruppenbereich (5184, card 11.31): ein Monat als
// Kalenderblatt mit der Liste seiner Einträge darunter — NUR ZUM LESEN, für
// jeden in der Gruppe (5113: kein Tipp ändert etwas). Geändert wird auf der
// Seite „Plan bearbeiten" › „Weitere Angaben" › „Ferien und Termine".
//
// Schulfrei (Ferien, Feiertag oder Schulferien des Lands ohne „Doch Schule",
// schulfreier Termin) liegt
// grün, heute ist umrandet, ein Termin mit Schule ist ein Punkt. Der
// Monatsname kommt aus Intl in der Sprache des Geräts.

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { TFunction } from "@/i18n/lookup";
import { timetableMonth, type TimetableMonthEntry, type TimetablePlan } from "@/app/lib/group-timetable";

const NAV_CLS =
  "inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/** `YYYY-MM` plus `n` months. */
function shiftMonth(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function datum(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function spanne(from: string, to: string): string {
  if (from === to) return datum(from);
  const [, m1, d1] = from.split("-");
  const [, m2, d2] = to.split("-");
  return `${d1}.${m1}.–${d2}.${m2}.`;
}

/** The second line of an entry — the same words as on the page „Plan bearbeiten". */
export function entryKindLabel(t: TFunction, e: TimetableMonthEntry): string {
  if ("schoolBreak" in e) return t("kreis.timetableFreeKindSchoolBreak");
  if (!("own" in e)) return t("kreis.timetableFreeKindPublic");
  if (e.own.kind === "holidays") return t("kreis.timetableFreeKindHolidays");
  return e.own.kind === "holiday" ? t("kreis.timetableFreeKindEventFree") : t("kreis.timetableFreeKindEvent");
}

export default function TimetableMonth({ plan, today }: { plan: TimetablePlan; today: string }) {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const { days, entries } = useMemo(() => timetableMonth(plan, month), [plan, month]);
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const title = new Intl.DateTimeFormat(i18n.language, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  // Monday first, like the timetable.
  const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const kurz = [1, 2, 3, 4, 5, 6, 0].map((d) => t(`kreis.weekdayShort${d}`));

  return (
    <div className="space-y-2" data-timetable-month={month}>
      <div className="flex items-center justify-between">
        <button type="button" aria-label={t("common.previousMonth")} onClick={() => setMonth(shiftMonth(month, -1))} className={NAV_CLS}>
          <ChevronLeft size={20} aria-hidden="true" className="rtl:rotate-180" />
        </button>
        <span className="text-sm font-semibold text-fg" aria-live="polite">{title}</span>
        <button type="button" aria-label={t("common.nextMonth")} onClick={() => setMonth(shiftMonth(month, 1))} className={NAV_CLS}>
          <ChevronRight size={20} aria-hidden="true" className="rtl:rotate-180" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {kurz.map((w) => (
          <div key={w} className="text-center text-[11px] font-bold text-fg-muted py-1" aria-hidden="true">{w}</div>
        ))}
        {Array.from({ length: offset }, (_, i) => <div key={`leer-${i}`} aria-hidden="true" />)}
        {days.map((d, i) => {
          const istHeute = d.date === today;
          const wochenende = (offset + i) % 7 > 4;
          const zahl = istHeute ? "text-accent" : d.free ? "text-icon-green" : wochenende ? "text-fg-muted" : "text-fg";
          return (
            <div
              key={d.date}
              data-day={d.date}
              data-free={d.free ? "1" : undefined}
              data-event={d.event ? "1" : undefined}
              className={`min-h-[36px] rounded-lg flex flex-col items-center justify-center gap-0.5 ${d.free ? "bg-icon-green-soft" : ""} ${istHeute ? "ring-1 ring-accent" : ""}`}
            >
              <span className={`text-[11px] font-bold ${zahl}`}>{i + 1}</span>
              {d.event && <span className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />}
              {(d.free || d.event) && (
                <span className="sr-only">
                  {[d.free ? t("kreis.timetableFree") : "", d.event ? t("kreis.timetableFreeKindEvent") : ""].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-fg-muted" aria-hidden="true">
        <span className="inline-flex items-center gap-1">
          <span className="w-3 h-3 rounded bg-icon-green-soft" />
          {t("kreis.timetableFree")}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-accent" />
          {t("kreis.timetableFreeKindEvent")}
        </span>
      </div>
      {entries.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.timetableMonthEmpty")}</p>
      ) : (
        <ul className="rounded-xl border border-line bg-surface-2 overflow-hidden">
          {entries.map((e, i) => {
            const key = "own" in e ? e.own.id : "schoolBreak" in e ? `sb-${e.schoolBreak.from}` : `ph-${e.publicHoliday.date}`;
            const name = "own" in e ? e.own.name : "schoolBreak" in e ? t(`kreis.schoolBreak${e.schoolBreak.key}`) : t(`kreis.holiday${e.publicHoliday.key}`);
            const wann = "own" in e ? spanne(e.own.from, e.own.to) : "schoolBreak" in e ? spanne(e.schoolBreak.from, e.schoolBreak.to) : datum(e.publicHoliday.date);
            return (
              <li key={key} className={i ? "border-t border-line" : ""}>
                <div className="w-full flex items-center gap-3 min-h-[44px] px-3 py-2 text-start">
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-fg">{name}</span>
                    <span className="block text-xs text-fg-muted">{entryKindLabel(t, e)}</span>
                  </span>
                  <span className="tabular-nums text-xs text-fg-muted">{wann}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
