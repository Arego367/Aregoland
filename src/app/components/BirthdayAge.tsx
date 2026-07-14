import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Cake } from "lucide-react";
import {
  computeAge,
  hasAge,
  sharedBirthdayDate,
  formatBirthdayFull,
  formatBirthdayFragment,
  type SharedBirthday,
} from "@/app/lib/birthday";

/**
 * Zeigt einen geteilten Geburtstag (Support #74). Bei vollem Datum das Alter in
 * Jahren plus die „Spielerei" (Monate/Tage/Stunden/Minuten/Sekunden) — die
 * Sekunden ticken live. Ohne Jahr nur Tag/Monat (kein Alter).
 *
 * EAA: `prefers-reduced-motion` friert die tickenden Sekunden ein (Standbild
 * statt Sekunden-Zähler); der Wert bleibt lesbar, nur ohne Bewegung.
 */
export default function BirthdayAge({ birthday }: { birthday: SharedBirthday }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language?.startsWith("en") ? "en-GB" : "de-DE";
  const nf = useMemo(() => new Intl.NumberFormat(locale), [locale]);

  const date = sharedBirthdayDate(birthday);
  const reduced = useMemo(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!date || reduced) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [date, reduced]);

  // Teil-Datum ohne Jahr → nur der Tag/Monat, kein Alter.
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

  const age = date ? computeAge(date.getTime(), nowMs) : null;
  const full = formatBirthdayFull(birthday, locale);

  if (!age) {
    // Geburtstag liegt in der Zukunft (Tippfehler) — nur das Datum zeigen.
    return (
      <p className="text-sm text-fg-muted mt-1 inline-flex items-center gap-1.5">
        <Cake size={14} className="text-icon-pink shrink-0" aria-hidden="true" />
        <span>{full}</span>
      </p>
    );
  }

  const ariaLabel = t("birthday.ageAria", {
    years: age.years,
    days: nf.format(age.totalDays),
  });

  return (
    <div
      className="mt-2 w-full rounded-xl bg-icon-pink-soft border border-icon-pink/30 px-3 py-2 text-center"
      role="group"
      aria-label={ariaLabel}
    >
      <div className="inline-flex items-center gap-1.5 text-icon-pink font-semibold">
        <Cake size={15} aria-hidden="true" />
        <span>{t("birthday.years", { count: age.years })}</span>
      </div>
      <p className="text-xs text-fg-muted mt-1 leading-relaxed" aria-hidden="true">
        {t("birthday.funLine", {
          months: nf.format(age.totalMonths),
          days: nf.format(age.totalDays),
          hours: nf.format(age.totalHours),
          minutes: nf.format(age.totalMinutes),
          seconds: nf.format(age.totalSeconds),
        })}
      </p>
      <p className="text-[11px] text-fg-muted mt-0.5">{full}</p>
    </div>
  );
}
