import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadDayWidgetFilter } from '@/app/lib/day-preferences';
import { BIRTHDAY_REMINDER_MAX, loadDayLayout } from '@/app/lib/day-layout';
import { loadRewardConfig, REWARD_MAX_WEEKLY_BONUS, REWARD_PRESETS } from '@/app/lib/task-rewards';
import i18n from '@/i18n/i18n';
import { alltagTasksAtOnce, TASKS_AT_ONCE } from '@/app/lib/task-places';
import { whenCards } from '@/app/lib/core/app-core';
import { loadDaysConfig } from '@/app/lib/days-config';

/**
 * 4947j (card 5 5.71, 5.60): Einstellungen › Alltag as read on this device —
 * since 4947f seven groups without accordion. `tasks`: „Aufgaben auf einmal"
 * is one of its pills; `reward`: how the points count reads as points per
 * task, weekly goal and bonus (6791: they stand on the page „Punkte · Privat");
 * `layout`:
 * the Tagesansicht rows and „Wochenplanung vorschlagen" (now the last row of
 * Wochenansicht) read; `week`: the Wochenansicht values are in range; `widget`:
 * the three switches read; `words`: the group heads and renamed rows have their
 * text, and the dropped explanations are gone. Nothing is set.
 */
export default scenarioOf({
  id: 'calendar.alltag-settings',
  texts: {
    title: 'Alltag-Einstellungen lesen',
    steps: {
      tasks: 'Aufgaben auf einmal',
      reward: 'Punkte je Aufgabe, Wochenziel und Bonus',
      layout: 'Tagesansicht und Wochenplanung',
      week: 'Wochenansicht',
      widget: 'Homescreen-Widget',
      words: 'Texte der Gruppen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('tasks', async () => {
      const n = alltagTasksAtOnce();
      if (!TASKS_AT_ONCE.includes(n)) throw new Error(`„Aufgaben auf einmal“ liest ${n}, keine der Pillen ${TASKS_AT_ONCE.join(', ')}`);
    });
    await ctx.step('reward', async () => {
      const c = loadRewardConfig();
      if (typeof c.enabled !== 'boolean') throw new Error('„Punkte sammeln“ liest keinen Schalter');
      const { weeklyGoalDays: goal, weeklyBonus: bonus, taskPoints: task = 1 } = c.scheme;
      if (!Number.isInteger(task) || task < 1) throw new Error(`Punkte je Aufgabe ${task} ist keine Zahl ab 1`);
      if (!Number.isInteger(goal) || goal < 1 || goal > 7) throw new Error(`Wochenziel ${goal} liegt nicht in 1–7`);
      if (!Number.isInteger(bonus) || bonus < 0 || bonus > REWARD_MAX_WEEKLY_BONUS) throw new Error(`Wochen-Bonus ${bonus} liegt nicht in 0–${REWARD_MAX_WEEKLY_BONUS}`);
      if (c.preset !== 'custom') {
        const p = REWARD_PRESETS[c.preset];
        if (p.weeklyGoalDays !== goal || p.weeklyBonus !== bonus) throw new Error(`das Beispiel ${c.preset} zeigt ${goal}/${bonus} statt seiner Werte ${p.weeklyGoalDays}/${p.weeklyBonus}`);
      }
      if (REWARD_PRESETS.pointsOnly.weeklyBonus !== 0) throw new Error('„Nur Punkte“ zeigt sich nicht als Bonus 0');
    });
    await ctx.step('layout', async () => {
      const l = loadDayLayout();
      const states = ['off', 'closed', 'open'];
      const bad = l.order.filter((k) => !states.includes(l.cards[k]));
      if (bad.length) throw new Error(`Karten ohne Aus · Zu · Offen: ${bad.join(', ')}`);
      if (typeof l.weekPlan !== 'boolean') throw new Error('„Wochenplanung vorschlagen“ liest keinen Schalter');
      if (typeof l.birthdays.show !== 'boolean') throw new Error('„Geburtstage in Alltag zeigen“ liest keinen Schalter');
      if (l.birthdays.reminders.length > BIRTHDAY_REMINDER_MAX) throw new Error(`${l.birthdays.reminders.length} Erinnerungen, mehr als ${BIRTHDAY_REMINDER_MAX}`);
    });
    await ctx.step('week', async () => {
      const d = loadDaysConfig();
      if (!(d.count >= 1 && d.count <= 7)) throw new Error(`„Tage nebeneinander“ liest ${d.count}`);
      if (d.selectedDays.length === 0) throw new Error('„Wochentage“ ist leer');
      if (!(d.startHour >= 0 && d.startHour < d.endHour && d.endHour <= 24)) throw new Error(`„Sichtbare Stunden“ ${d.startHour}–${d.endHour}`);
    });
    await ctx.step('widget', async () => {
      const w = loadDayWidgetFilter();
      for (const k of ['events', 'tasks', 'lists'] as const) {
        if (typeof w[k] !== 'boolean') throw new Error(`Widget-Schalter ${k} liest ${String(w[k])}`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of [
        'calendarSettings.groupTasks', 'calendarSettings.groupEvents', 'daySettings.layoutTitle', 'daySettings.weekTitle',
        'daySettings.birthdaysTitle', 'daySettings.cookingTitle', 'calendarSettings.widgetTitle', 'kreis.tasksAtOnce',
        'calendarSettings.rewardEnable', 'calendarSettings.pointsSetUp', 'points.perTask', 'calendarSettings.rewardGoalLabel', 'calendarSettings.rewardBonusLabel',
        'daySettings.daysCount', 'daySettings.weekdays', 'daySettings.weekPlanTitle', 'calendar.icsImportMenu', 'calendar.icsExportMenu',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
      for (const key of ['daySettings.weekPlanSection', 'calendarSettings.widgetAndroidNote', 'daySettings.contactsHint', 'calendarSettings.rewardDesc', 'settings.childRewardsTitle', 'daySettings.ownAdd']) {
        if (i18n.exists(key)) throw new Error(`der weggefallene Text ${key} steht noch`);
      }
    });
  },
});
