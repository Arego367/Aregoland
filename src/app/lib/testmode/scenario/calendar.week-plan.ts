import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { WEEK_PLAN_HANDLED_KEY, WEEK_PLAN_STEP_COUNT, isWeekHandled, isWeekPlanImpulseDue, markWeekHandled, previousWeekDayIsos, weekDayIsos, weekStartIso } from '@/app/lib/week-plan';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5808 (card 5 5.63): the week-plan help. The week's Monday and its seven
 * days come from the core; the „handled" marker hides the impulse for its
 * week only, and the impulse is due for the current and the next week alone;
 * the dialog's intro names the dialog's real step count and its empty-time-
 * block hint points to where time blocks live (Einstellungen › Alltag), not
 * to a ➕ the Alltag header does not have. Example weeks in March 2020 only:
 * the stored marker list is swapped for an empty one and put back within one
 * synchronous turn, so the real banner never changes.
 */
export default scenarioOf({
  id: 'calendar.week-plan',
  texts: {
    title: 'Alltag: Wochenplanung',
    steps: {
      week: 'Die Woche beginnt am Montag und hat sieben Tage, die Vorwoche davor',
      impulse: "Der Vorschlag kommt nur für diese und die nächste Woche und bleibt nach „Los geht's“ oder „Später“ für diese Woche weg",
      texts: 'Der Dialog nennt seine echte Zahl Schritte und zeigt für Zeitblöcke auf Einstellungen › Alltag',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('week', async () => {
      const mon = weekStartIso('2020-03-15');
      if (mon !== '2020-03-09') throw new Error(`Sunday 2020-03-15 belongs to the week of ${mon}, not of Monday 2020-03-09`);
      const days = weekDayIsos('2020-03-11');
      if (days.length !== 7 || days[0] !== '2020-03-09' || days[6] !== '2020-03-15') throw new Error(`the week reads ${days.join(',')}`);
      const prev = previousWeekDayIsos('2020-03-11');
      if (prev[0] !== '2020-03-02' || prev[6] !== '2020-03-08') throw new Error(`last week reads ${prev.join(',')}`);
    });
    await ctx.step('impulse', async () => {
      const before = readLocal(WEEK_PLAN_HANDLED_KEY);
      let found: string | null = null;
      try {
        writeLocal(WEEK_PLAN_HANDLED_KEY, '[]');
        const today = '2020-03-11';
        if (!isWeekPlanImpulseDue(today, today)) found = 'an unhandled current week asks no impulse';
        else if (!isWeekPlanImpulseDue('2020-03-18', today)) found = 'an unhandled next week asks no impulse';
        else if (isWeekPlanImpulseDue('2020-03-25', today)) found = 'the week after next already asks';
        else if (isWeekPlanImpulseDue('2020-03-04', today)) found = 'a past week still asks';
        else {
          markWeekHandled('2020-03-12', today);
          if (!isWeekHandled('2020-03-09')) found = 'after „Los geht\'s"/„Später" the week is not handled';
          else if (isWeekPlanImpulseDue(today, today)) found = 'a handled week still asks';
          else if (!isWeekPlanImpulseDue('2020-03-18', today)) found = 'handling this week hid next week too';
        }
      } finally {
        if (before === null) dropLocal(WEEK_PLAN_HANDLED_KEY);
        else writeLocal(WEEK_PLAN_HANDLED_KEY, before);
      }
      if (found) throw new Error(found);
    });
    await ctx.step('texts', async () => {
      const lang = (i18n.language || '').slice(0, 2);
      const intro = i18n.t('day.weekPlanIntro');
      const none = i18n.t('day.weekPlanBlocksNone');
      const words: Record<number, Record<string, string>> = { 2: { de: 'zwei', en: 'two' }, 3: { de: 'drei', en: 'three' } };
      const word = words[WEEK_PLAN_STEP_COUNT]?.[lang];
      if (word && !intro.toLowerCase().includes(word)) throw new Error(`the intro „${intro}" does not name the dialog's ${WEEK_PLAN_STEP_COUNT} steps`);
      if (none.includes('➕')) throw new Error(`the hint „${none}" points at a ➕ the Alltag header does not have`);
      const settings = i18n.t('settings.title');
      const day = i18n.t('dashboard.calendar');
      if (!none.includes(settings) || !none.includes(day)) throw new Error(`the hint „${none}" does not name ${settings} › ${day}`);
    });
  },
});
