import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { newReminderRow, ruleToRow, rowToRule, savedTaskReminders } from '@/app/components/task-reminder-rows';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4894 (card 0.1.119 „Aras 4894 (Fassung 2 …)"): the one task window's
 * reminders are rows as the appointment's — on the due date, 1 day / 1 week
 * before, „Eigene" (n days or weeks), or one day of their own that needs no
 * due date; each row read back as the rule it was, an old single reminder as
 * one row; what is saved without a due date; the window's new texts there and
 * the dropped ones gone. Pure: nothing is written.
 */
export default scenarioOf({
  id: 'calendar.task-window',
  timeoutMs: 10_000,
  async run(ctx) {
    // 4477qz: the rows are read and written by the core's cards module.
    await whenCards();
    await ctx.step('rows', async () => {
      const rules = [
        { atMinutes: 540, channel: 'push' as const },
        { atMinutes: 1080, channel: 'push' as const, leadDays: 1 },
        { atMinutes: 480, channel: 'push' as const, leadDays: 7 },
        { atMinutes: 600, channel: 'push' as const, leadDays: 3 },
        { atMinutes: 600, channel: 'push' as const, leadDays: 14 },
        { atMinutes: 660, channel: 'push' as const, onDate: '2026-12-24' },
      ];
      const choices = rules.map((r) => ruleToRow(r).choice).join();
      if (choices !== 'due,day1,week1,custom,custom,date') throw new Error(`rows read as ${choices}`);
      const back = rules.map((r) => JSON.stringify(rowToRule(ruleToRow(r))));
      const want = rules.map((r) => JSON.stringify(r));
      if (back.join() !== want.join()) throw new Error(`a row did not read back: ${back.join(' | ')}`);
      const weeks = ruleToRow(rules[4]);
      if (weeks.customUnit !== 'weeks' || weeks.customN !== 2) throw new Error(`14 days read as ${weeks.customN} ${weeks.customUnit}`);
      if (ruleToRow({ offsetMinutes: 60 }).minutes !== 480) throw new Error('an old reminder lost its time');
    });
    await ctx.step('saved', async () => {
      const rows = [newReminderRow(), { ...newReminderRow(), choice: 'date' as const, date: '2026-12-24' }, { ...newReminderRow(), choice: 'day1' as const }];
      const withDue = savedTaskReminders(rows, true);
      if (withDue.reminders?.length !== 3 || withDue.reminder?.atMinutes !== 540 || withDue.reminder.leadDays) throw new Error(`with a due date ${JSON.stringify(withDue)}`);
      const without = savedTaskReminders(rows, false);
      if (without.reminders?.length !== 1 || !without.reminders[0].onDate || without.reminder) throw new Error(`without a due date ${JSON.stringify(without)}`);
      if (savedTaskReminders([], true).reminders !== undefined) throw new Error('no row saved a reminder');
    });
    await ctx.step('texts', async () => {
      for (const key of ['day.taskGroupFor', 'day.taskGroupWhat', 'day.peopleAll', 'day.peopleOnlyYou', 'day.peopleSelfRow', 'day.peopleSearch', 'day.peopleSearchNone', 'day.taskVisibleGroup', 'day.taskVisibleHouse', 'day.approvalReportSubmit', 'day.approvalWithdraw', 'day.approvalApprove', 'day.approvalReject', 'day.approvalPendingPill', 'day.taskVisibleOn', 'day.taskVisibleOff', 'day.reminderOnDue', 'day.reminderWeekBefore', 'day.reminderOnDate', 'day.blockerSearch', 'day.blockerSearchNone', 'calendar.duplicate', 'calendar.copySuffix', 'calendar.bdAddReminder']) {
        if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
      }
      // 4900: a missing key never comes back raw (humanizeMissingKey), so ask the store.
      for (const key of ['day.taskGroupWhoWhat', 'day.taskViewersTitle', 'day.editorReminderEnable', 'day.editorReminderTime']) {
        if (i18n.exists(key)) throw new Error(`text ${key} is still there`);
      }
    });
  },
});
