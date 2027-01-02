/**
 * The repetition of the pages „Neuer Termin“ (4115) and „Neue Aufgabe“ (4390),
 * card 0.1.113: a switch „Wiederholen“, then „Alle [n] [Tag/Woche/Monat/Jahr]“
 * (singular at 1), weekday pills for weeks with the anchor date's weekday
 * preset, then „Endet“ — no preset list, no „Eigene“. One part, so both pages
 * repeat the same way. The caller holds the value and turns it into a rule
 * with {@link repeatToRRule}; a rule the fields cannot express stays with the
 * caller (shown read-only), it never reaches this part.
 */
import { useTranslation } from "@/i18n/react";
import type { RecurrenceFreq } from "@/app/types";
import { buildRRule, parseRRule } from "@/app/lib/rrule";
import SettingRow from "./SettingRow";
import NumberField from "./NumberField";
import SelectField from "./SelectField";
import MultiSelect from "./MultiSelect";
import ChoicePills from "./ChoicePills";
import TextField from "./TextField";
import { FormHead } from "./FormGroup";

export type RecurrenceUnit = "days" | "weeks" | "months" | "years";
export type RepeatEnd = "never" | "count" | "until";

export interface RepeatValue {
  on: boolean;
  /** „Alle n …“, 1..999. */
  n: number;
  unit: RecurrenceUnit;
  /** BYDAY codes, weeks only. */
  weekdays: string[];
  end: RepeatEnd;
  /** „Nach Anzahl“: how many times. */
  count: number;
  /** „Am Datum“: YYYY-MM-DD or "". */
  until: string;
}

/** BYDAY codes in Monday-first order — the index matches `calendar.weekdaysShort`. */
export const BYDAY_ORDER = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The BYDAY code of a date's weekday (`2026-11-02` → `MO`); "" for no date. */
export function weekdayCodeOf(dateStr: string): string {
  if (!DATE_RE.test(dateStr)) return "";
  const [y, m, d] = dateStr.split("-").map((p) => parseInt(p, 10));
  return BYDAY_ORDER[(new Date(y, m - 1, d).getDay() + 6) % 7];
}

export function recurrenceUnitToFreq(unit: RecurrenceUnit): RecurrenceFreq {
  switch (unit) {
    case "days": return "DAILY";
    case "weeks": return "WEEKLY";
    case "months": return "MONTHLY";
    case "years": return "YEARLY";
  }
}

export function freqToRecurrenceUnit(freq: RecurrenceFreq): RecurrenceUnit {
  switch (freq) {
    case "DAILY": return "days";
    case "WEEKLY": return "weeks";
    case "MONTHLY": return "months";
    case "YEARLY": return "years";
  }
}

/** The plural unit after „Alle 2 …“ — `calendar.unitDays` …. */
export function recurrenceUnitKey(unit: RecurrenceUnit): string {
  return `calendar.unit${unit.charAt(0).toUpperCase()}${unit.slice(1)}`;
}

/** The singular unit after „Alle 1 …“ (4115). */
const RECURRENCE_UNIT_ONE_KEY: Record<RecurrenceUnit, string> = {
  days: "calendar.form.unitDay",
  weeks: "calendar.form.unitWeek",
  months: "calendar.form.unitMonth",
  years: "calendar.form.unitYear",
};

/**
 * A stored rule read into the fields; no rule = the switch off, with the
 * anchor's weekday preset for the day it is switched on.
 */
export function repeatFromRRule(rrule: string | undefined, anchorDate: string): RepeatValue {
  const parsed = rrule ? parseRRule(rrule) : null;
  const preset = weekdayCodeOf(anchorDate);
  return {
    on: !!parsed,
    n: parsed ? Math.max(1, parsed.interval || 1) : 1,
    unit: parsed ? freqToRecurrenceUnit(parsed.freq) : "weeks",
    // A weekly rule without BYDAY means exactly the anchor's day (Aras 4115n).
    weekdays: parsed?.byday?.length ? parsed.byday : preset ? [preset] : [],
    end: parsed?.count !== undefined ? "count" : parsed?.until ? "until" : "never",
    count: parsed?.count ?? 10,
    until: parsed?.until ?? "",
  };
}

/** The rule the fields mean; `undefined` with the switch off. */
export function repeatToRRule(v: RepeatValue): string | undefined {
  if (!v.on) return undefined;
  // BYDAY only on a weekly rule, Monday first and each once.
  const days = v.unit === "weeks" ? BYDAY_ORDER.filter((c) => v.weekdays.includes(c)) : [];
  // COUNT and UNTIL exclude each other (RFC 5545).
  return buildRRule({
    freq: recurrenceUnitToFreq(v.unit),
    interval: v.n > 1 ? v.n : undefined,
    count: v.end === "count" ? Math.max(1, v.count) : undefined,
    until: v.end === "until" && v.until ? v.until : undefined,
    byday: days.length > 0 ? [...days] : undefined,
  });
}

/**
 * The end „Am Datum“ without a date would be an endless series, a date before
 * the anchor a series without one occurrence (2944b #21) — the error text, or
 * null. `beforeKey` names the anchor in the page's own words.
 */
export function repeatUntilError(
  v: RepeatValue,
  anchorDate: string,
  t: (key: string) => string,
  beforeKey: string,
): string | null {
  if (!v.on || v.end !== "until") return null;
  if (!DATE_RE.test(v.until)) return t("calendar.recurEndUntilMissing");
  return DATE_RE.test(anchorDate) && v.until < anchorDate ? t(beforeKey) : null;
}

/** The anchor date moved: the preset weekday follows while it is still only the preset. */
export function repeatFollowAnchor(v: RepeatValue, before: string, after: string): RepeatValue {
  const was = weekdayCodeOf(before);
  const now = weekdayCodeOf(after);
  if (was && now && v.weekdays.length === 1 && v.weekdays[0] === was) return { ...v, weekdays: [now] };
  if (!was && now && v.weekdays.length === 0) return { ...v, weekdays: [now] };
  return v;
}

interface Props {
  value: RepeatValue;
  onChange: (next: RepeatValue) => void;
  /** The date the series hangs on: the appointment's start, the task's due date. */
  anchorDate: string;
  /** The switch greyed (a task without a due date); the hint stands below it. */
  disabled?: boolean;
  /** The text under a disabled switch. */
  disabledHint?: string;
  untilError?: string | null;
}

export default function RepeatPart({ value: v, onChange, anchorDate, disabled, disabledHint, untilError }: Props) {
  const { t } = useTranslation();
  const weekdaysShort = t("calendar.weekdaysShort", { returnObjects: true }) as string[];
  // The full form for the screen reader — the pill shows the short one (0.1.38).
  const weekdaysFull = t("calendar.weekdaysFull", { returnObjects: true }) as string[];
  const preset = weekdayCodeOf(anchorDate);
  const withPreset = (next: RepeatValue): RepeatValue =>
    next.weekdays.length === 0 && preset ? { ...next, weekdays: [preset] } : next;
  const set = (patch: Partial<RepeatValue>) => onChange({ ...v, ...patch });
  const unitWord = (unit: RecurrenceUnit, n: number) =>
    t(n === 1 ? RECURRENCE_UNIT_ONE_KEY[unit] : recurrenceUnitKey(unit));
  const on = v.on && !disabled;

  return (
    <>
      <SettingRow
        title={t("calendar.form.repeat")}
        checked={on}
        onChange={(next) => onChange(next ? withPreset({ ...v, on: true }) : { ...v, on: false })}
        disabled={disabled}
      />
      {disabled && disabledHint && <p className="text-xs text-fg-muted">{disabledHint}</p>}
      {on && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-fg shrink-0">{t("calendar.form.every")}</span>
          <NumberField
            ariaLabel={t("calendar.recurrenceIntervalValue")}
            min={1}
            max={999}
            value={v.n}
            onChange={(raw) => set({ n: Math.max(1, Math.round(raw ?? 1)) })}
            className="w-[max(5rem,calc(5ch+1.75rem))] shrink-0"
          />
          <SelectField<RecurrenceUnit>
            value={v.unit}
            onChange={(unit) => onChange(unit === "weeks" ? withPreset({ ...v, unit }) : { ...v, unit })}
            ariaLabel={t("calendar.recurrenceIntervalValue")}
            className="flex-1"
            options={(["days", "weeks", "months", "years"] as const).map((u) => ({ value: u, label: unitWord(u, v.n) }))}
          />
        </div>
      )}
      {on && v.unit === "weeks" && (
        <div>
          <FormHead>{t("calendar.recurWeekdays")}</FormHead>
          <MultiSelect<string>
            options={BYDAY_ORDER.map((code, i) => ({
              value: code as string,
              label: weekdaysFull[i] ?? weekdaysShort[i],
              shortLabel: weekdaysShort[i],
            }))}
            value={v.weekdays}
            onChange={(weekdays) => set({ weekdays })}
            ariaLabel={t("calendar.recurWeekdays")}
            summary={t("calendar.recurWeekdaysSummary", { count: v.weekdays.length })}
            requireOne
          />
        </div>
      )}
      {on && (
        <div>
          <FormHead>{t("calendar.recurEnd")}</FormHead>
          {/* Auswahl-Pillen (0.1.15): drei kurze Beschriftungen, eine Wahl. */}
          <ChoicePills<RepeatEnd>
            options={[
              { value: "never", label: t("calendar.recurEndNever") },
              { value: "count", label: t("calendar.recurEndAfter") },
              { value: "until", label: t("calendar.recurEndOn") },
            ]}
            value={v.end}
            onChange={(end) => set({ end })}
            ariaLabel={t("calendar.recurEnd")}
          />
          {v.end === "count" && (
            <div className="mt-3 flex items-center gap-2">
              <NumberField
                ariaLabel={t("calendar.recurEndCountLabel")}
                min={1}
                max={999}
                value={v.count}
                onChange={(raw) => set({ count: Math.max(1, Math.round(raw ?? 1)) })}
                className="w-[max(5rem,calc(5ch+1.75rem))] shrink-0"
              />
              <span className="text-sm text-fg-muted">{t("calendar.recurEndCountSuffix")}</span>
            </div>
          )}
          {v.end === "until" && (
            <div className="mt-3">
              <TextField
                form="date"
                ariaLabel={t("calendar.recurEndUntilLabel")}
                value={v.until}
                onChange={(until) => set({ until })}
                error={untilError ?? undefined}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
