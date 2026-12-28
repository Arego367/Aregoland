import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { birthdayAges, birthdayDateInYear, birthdayReminderDate, daysInMonth, parseBirthdayDE } from '@/app/lib/calendar-birthdays';
import { isContactBirthday, shownBirthdays } from '@/app/lib/calendar-birthday-sources';
import { calendarSubsEndedNoticePending, endInAppCalendarSubscriptions, SUBS_ENDED_EVENT } from '@/app/lib/calendar-subscriptions';
import { loadDayLayout } from '@/app/lib/day-layout';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4169f (card 5 5.11, 5.31, 5.84): the birthdays and the one-time end of the
 * in-app calendar subscriptions run in the core's cards module (parts
 * `birthdays` and `subs`) — impossible days are refused and 29 February
 * stands on 28 February in a common year, the new age counts on the day
 * itself, a reminder a month before 31 March falls on the last day of
 * February at the same time, what the Alltag shows follows the switch and
 * holds only readable dates (whole numbers in range), and ending the old
 * subscriptions a second time ends nothing more. Example dates only: no
 * birthday is saved or sent; the end runs as on every start.
 */
export default scenarioOf({
  id: 'calendar.birthdays',
  texts: {
    title: 'Alltag: Geburtstage und beendete Kalender-Abos',
    steps: {
      dates: 'Unmögliche Tage werden abgelehnt, der 29. Februar steht sonst am 28.',
      ages: 'Am Geburtstag selbst gilt schon das neue Alter',
      reminder: 'Eine Erinnerung einen Monat vorher fällt auf den richtigen Tag zur selben Uhrzeit',
      shown: 'Der Alltag zeigt Geburtstage nur eingeschaltet und nur mit lesbarem Datum',
      subs: 'Die alten Kalender-Abos werden nur einmal beendet',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('dates', async () => {
      if (parseBirthdayDE('29.02.2023') !== null) throw new Error('den 29.02.2023 gibt es nicht, er wird aber angenommen');
      const leap = parseBirthdayDE('29.02.2024');
      if (leap?.day !== 29 || leap.month !== 2 || leap.year !== 2024) throw new Error(`„29.02.2024" wird als ${JSON.stringify(leap)} gelesen`);
      if (parseBirthdayDE('31.04.') !== null) throw new Error('den 31. April gibt es nicht, er wird aber angenommen');
      if (daysInMonth(2, 2024) !== 29 || daysInMonth(2, 2025) !== 28) throw new Error('der Februar hat die falsche Zahl Tage');
      const moved = birthdayDateInYear('02-29', 2025);
      if (moved !== '2025-02-28') throw new Error(`ein Geburtstag am 29.02. steht 2025 auf ${moved ?? 'keinem Tag'} statt am 28.02.`);
    });
    await ctx.step('ages', async () => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const mmdd = `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const a = birthdayAges(mmdd, now.getFullYear() - 30, now);
      if (a?.current !== 30 || a.next !== 31) throw new Error(`am Geburtstag selbst gilt ${a?.current ?? 'kein'} Jahre statt 30`);
      if (birthdayAges(mmdd, now.getFullYear() + 1, now) !== null) throw new Error('ein Geburtsjahr in der Zukunft ergibt ein Alter');
    });
    await ctx.step('reminder', async () => {
      // Fixed day.month. hour:minute, not toLocaleString — same text under every app language (6018).
      const pad = (n: number) => String(n).padStart(2, '0');
      const day = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
      const at = birthdayReminderDate(new Date(2027, 2, 31, 9, 30), { count: 1, unit: 'months' });
      if (at.getFullYear() !== 2027 || at.getMonth() !== 1 || at.getDate() !== 28 || at.getHours() !== 9 || at.getMinutes() !== 30) {
        throw new Error(`einen Monat vor dem 31.03. erinnert es am ${day(at)} ${at.getHours()}:${pad(at.getMinutes())} statt am 28.02. um 9:30`);
      }
      const week = birthdayReminderDate(new Date(2027, 2, 31, 9, 30), { count: 1, unit: 'weeks' });
      if (week.getMonth() !== 2 || week.getDate() !== 24) throw new Error(`eine Woche vor dem 31.03. erinnert es am ${day(week)}`);
    });
    await ctx.step('shown', async () => {
      const shown = shownBirthdays();
      if (!loadDayLayout().birthdays.show && shown.length) throw new Error(`Geburtstage sind ausgeschaltet, aber ${shown.length} stehen im Alltag`);
      for (const bd of shown) {
        if (!/^\d{2}-\d{2}$/.test(bd.date) || birthdayDateInYear(bd.date, 2028) === null) throw new Error(`ein gezeigter Geburtstag hat das Datum „${String(bd.date)}"`);
        if (bd.year !== undefined && !(Number.isInteger(bd.year) && bd.year >= 1 && bd.year <= 9999)) throw new Error(`ein Geburtstag ${isContactBirthday(bd) ? 'eines Kontakts ' : ''}hat das Jahr „${String(bd.year)}"`);
      }
    });
    await ctx.step('subs', async () => {
      endInAppCalendarSubscriptions();
      let fired = 0;
      const on = () => { fired += 1; };
      window.addEventListener(SUBS_ENDED_EVENT, on);
      try {
        endInAppCalendarSubscriptions();
      } finally {
        window.removeEventListener(SUBS_ENDED_EVENT, on);
      }
      if (fired) throw new Error('die alten Kalender-Abos wurden ein zweites Mal beendet');
      if (typeof calendarSubsEndedNoticePending() !== 'boolean') throw new Error('ob der Hinweis „Abos beendet" noch steht, ist unklar');
    });
  },
});
