import { useEffect, useState } from "react";
import { useReducedMotion } from "@/app/components/ui/motion";
import { useTranslation } from "@/i18n/react";
import { Cake } from "lucide-react";
import {
  computeAge,
  hasAge,
  sharedBirthdayDate,
  formatBirthdayFull,
  formatBirthdayFragment,
  visibleAgeUnits,
  type AgeParts,
  type AgeUnit,
  type SharedBirthday,
} from "@/app/lib/birthday";

/**
 * Zeigt einen geteilten Geburtstag (Support #74). Bei vollem Datum das Alter —
 * seit Support #87 in genau den Einheiten, die der Absender freigegeben hat.
 * Die gröbste davon trägt die Kopfzeile, der Rest die „Spielerei"-Zeile
 * darunter. Sekunden ticken live. Ohne volles Datum nur das Teil-Datum, das der
 * Absender freigegeben hat (kein Alter berechenbar).
 *
 * EAA: `prefers-reduced-motion` friert die tickenden Sekunden ein (Standbild
 * statt Sekunden-Zähler); der Wert bleibt lesbar, nur ohne Bewegung.
 */

/** Kopfzeile je Einheit („43 Jahre alt"). */
const LEAD_KEYS: Record<AgeUnit, string> = {
  years: "birthday.age_years",
  months: "birthday.age_months",
  days: "birthday.age_days",
  hours: "birthday.age_hours",
  minutes: "birthday.age_minutes",
  seconds: "birthday.age_seconds",
};

/** Nebenzeile je Einheit („6.783 Tage"). */
const REST_KEYS: Record<AgeUnit, string> = {
  years: "birthday.count_years",
  months: "birthday.count_months",
  days: "birthday.count_days",
  hours: "birthday.count_hours",
  minutes: "birthday.count_minutes",
  seconds: "birthday.count_seconds",
};

function unitValue(age: AgeParts, unit: AgeUnit): number {
  switch (unit) {
    case "years": return age.years;
    case "months": return age.totalMonths;
    case "days": return age.totalDays;
    case "hours": return age.totalHours;
    case "minutes": return age.totalMinutes;
    case "seconds": return age.totalSeconds;
  }
}

export default function BirthdayAge({ birthday }: { birthday: SharedBirthday }) {
  const { t, i18n } = useTranslation();
  // 2943: die eingestellte Sprache selbst (nicht nur en/de) — `Intl` kennt jede.
  const locale = (() => {
    try { return Intl.DateTimeFormat.supportedLocalesOf([i18n.language || "de-DE"])[0] ?? "de-DE"; }
    catch { return "de-DE"; }
  })();

  const dateMs = sharedBirthdayDate(birthday)?.getTime();
  const units = visibleAgeUnits(birthday);
  // Takt nur, wenn eine Einheit ihn braucht: Sekunden und Minuten ändern sich,
  // während man hinsieht. Ab Stunden aufwärts stimmt der Stand vom Aufbau lange
  // genug — ein Sekunden-Takt liefe dafür ins Leere.
  const ticks = units.includes("seconds") || units.includes("minutes");
  // `useReducedMotion` statt einer eigenen matchMedia-Abfrage: die App hat einen
  // EIGENEN Schalter „Animationen aus" (Erscheinungsbild), der unabhängig von der
  // System-Einstellung wirkt und über `MotionConfig` läuft. Eine matchMedia-Abfrage
  // sähe nur das System und ließe die Sekunden trotz abgeschalteter Animationen
  // weiterticken; die CSS-Klemmung greift bei einem `setInterval` nicht. Reagiert
  // zudem live, wenn der Schalter bei offener Seite umgelegt wird.
  const reduced = useReducedMotion();

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (dateMs == null || reduced || !ticks) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [dateMs, reduced, ticks]);

  // Teil-Datum → nur der freigegebene Ausschnitt, kein Alter.
  if (!hasAge(birthday)) {
    const frag = formatBirthdayFragment(birthday, locale);
    if (!frag) return null;
    return (
      <p className="text-sm text-fg-muted mt-1 inline-flex items-center gap-1.5">
        <Cake size={14} className="text-icon-pink shrink-0" aria-hidden="true" />
        <span>{t("birthday.onlyDate", { date: frag })}</span>
      </p>
    );
  }

  const age = dateMs != null ? computeAge(dateMs, nowMs) : null;
  const full = formatBirthdayFull(birthday, locale);

  // Zukunfts-Datum (Tippfehler) oder keine Einheit freigegeben → nur das Datum.
  if (!age || units.length === 0) {
    return (
      <p className="text-sm text-fg-muted mt-1 inline-flex items-center gap-1.5">
        <Cake size={14} className="text-icon-pink shrink-0" aria-hidden="true" />
        <span>{full}</span>
      </p>
    );
  }

  const [lead, ...rest] = units;
  const leadText = t(LEAD_KEYS[lead], { count: unitValue(age, lead) });
  const restText = rest.map((u) => t(REST_KEYS[u], { count: unitValue(age, u) })).join(" · ");

  return (
    <div
      className="mt-2 w-full rounded-xl bg-icon-pink-soft border border-icon-pink/30 px-3 py-2 text-center"
      role="group"
      aria-label={restText ? t("birthday.ageAria", { age: leadText, rest: restText }) : leadText}
    >
      <div className="inline-flex items-center gap-1.5 text-icon-pink font-semibold">
        <Cake size={15} aria-hidden="true" />
        <span>{leadText}</span>
      </div>
      {restText && (
        <p className="text-xs text-fg-muted mt-1 leading-relaxed" aria-hidden="true">
          {t("birthday.funLine", { rest: restText })}
        </p>
      )}
      <p className="text-[11px] text-fg-muted mt-0.5">{full}</p>
    </div>
  );
}
