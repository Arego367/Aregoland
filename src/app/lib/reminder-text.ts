/**
 * Erinnerungs-Texte — aus der STRUKTUR (`ReminderText`) in der aktuellen
 * App-Sprache gerendert (2944d #17).
 *
 * Vorher standen die Sätze fest auf Deutsch im Planer („Termin: …", „… Uhr",
 * deutsche Monatsnamen). Jetzt trägt jeder Plan-Eintrag seine Struktur (`msg`)
 * und daneben den fertigen Text in der Sprache, die beim Planen galt:
 *  - der lokale Läufer (PC-App, Browser ohne Erlaubnis) rendert zur Feuer-Zeit
 *    neu aus `msg` — er hat den Wortschatz;
 *  - Service Worker und Android-Wecker haben keinen; für sie schreibt der Planer
 *    bei jedem Sprachwechsel alle Einträge mit `msg` neu
 *    (`rerenderStoredReminders` in reminder-replan.ts) und spiegelt sie neu.
 *
 * Interpolation ohne HTML-Escaping: das Ergebnis landet in einer Meldung, nicht
 * im DOM — ein „&" im Termin-Namen soll „&" bleiben, nicht „&amp;" werden.
 */

import i18n from "@/i18n/i18n";
import { appLocale, formatClockStamp } from "@/app/lib/clock-format";
import { getTaskNudgeCopy } from "@/app/lib/nudge-copy";
import type { ReminderText } from "@/app/lib/reminder-store";

const RAW = { interpolation: { escapeValue: false } } as const;

function t(key: string, vars?: Record<string, unknown>): string {
  return i18n.t(key, { ...RAW, ...(vars ?? {}) }) as string;
}

/** Die generische Überschrift, wenn der Termin-Name nicht gezeigt werden darf. */
export function genericReminderTitle(): string {
  return t("day.reminderText.generic");
}

/** „6. Juli" (bzw. die Form der App-Sprache) aus "MM-DD". */
function birthdayDateLabel(mmdd: string): string {
  const [m, d] = mmdd.split("-").map((n) => parseInt(n, 10));
  if (!Number.isFinite(m) || !Number.isFinite(d)) return mmdd;
  // Ein Schaltjahr, damit der 29. Februar gültig bleibt.
  const date = new Date(2000, m - 1, d);
  try {
    return date.toLocaleDateString(appLocale(), { day: "numeric", month: "long" });
  } catch {
    return mmdd;
  }
}

/** "YYYY-MM-DD" kurz in der App-Sprache. */
function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map((n) => parseInt(n, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return iso;
  try {
    return new Date(y, m - 1, d).toLocaleDateString(appLocale(), { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return iso;
  }
}

/** Uhrzeit-Text eines "HH:mm" in der App-Sprache („14:30 Uhr" auf Deutsch). */
function atTime(hhmm: string): string {
  return t("day.reminderText.at", { time: formatClockStamp(hhmm) });
}

/** Titel + Text einer Erinnerung in der aktuellen Sprache. */
export function renderReminderText(msg: ReminderText): { title: string; body: string } {
  switch (msg.k) {
    case "event":
      return {
        title: t("day.reminderText.eventTitle", { title: msg.title }),
        body: msg.allday || !msg.time ? t("day.reminderText.allDay") : atTime(msg.time),
      };
    case "slot":
      return {
        title: t("day.reminderText.slotTitle", { title: msg.title }),
        body: t("day.reminderText.slotBody", { time: formatClockStamp(msg.start) }),
      };
    case "cancel":
      if (msg.status === "cancelled") {
        return {
          title: t("day.reminderText.cancelTitle", { subject: msg.subject }),
          body: t("day.reminderText.cancelBody", { subject: msg.subject, time: formatClockStamp(msg.time) }),
        };
      }
      return {
        title: t("day.reminderText.substTitle", { subject: msg.subject }),
        body: msg.teacher
          ? t("day.reminderText.substBody", { subject: msg.subject, time: formatClockStamp(msg.time), teacher: msg.teacher })
          : t("day.reminderText.substBodyNoTeacher", { subject: msg.subject, time: formatClockStamp(msg.time) }),
      };
    case "birthday": {
      const date = birthdayDateLabel(msg.date);
      return {
        title: t("day.reminderText.birthdayTitle", { name: msg.name }),
        body: typeof msg.age === "number" && msg.age > 0
          ? t("day.reminderText.birthdayAge", { date, age: msg.age })
          : date,
      };
    }
    case "block":
      return {
        title: t("day.reminderText.blockTitle", { name: msg.name }),
        body: atTime(msg.time),
      };
    case "nudge": {
      // Alters-Stufe zum Feuer-Tag, nicht zum Planungs-Tag — dieselbe Antwort,
      // egal wann (und in welcher Sprache) gerendert wird.
      const [y, m, d] = msg.day.split("-").map((n) => parseInt(n, 10));
      const at = Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d) ? new Date(y, m - 1, d, 11) : new Date();
      return getTaskNudgeCopy({ id: msg.taskId, title: msg.title, createdAt: msg.createdAt }, msg.day, at);
    }
    case "taskDue":
      return {
        title: t("day.reminderText.taskDueTitle", { title: msg.title, time: formatClockStamp(msg.time) }),
        body: dayLabel(msg.date),
      };
    case "task":
      return {
        title: t("day.reminderText.taskTitle", { title: msg.title }),
        body: msg.description ? msg.description.slice(0, 120) : dayLabel(msg.date),
      };
  }
}
