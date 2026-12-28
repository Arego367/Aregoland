import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { repeatFollowAnchor, repeatFromRRule, repeatToRRule, repeatUntilError } from '@/app/components/RepeatPart';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4390 (card 5.39, 0.1.113 „Neue Aufgabe“, second round): a task repeats the
 * way an appointment does — „Wiederholen“, „Alle [n] [Einheit]“, the weekdays
 * with the due date's day preset, „Endet“. Reads the fields into a rule and the
 * rule back into the fields, the preset following a moved due date, and the
 * page's new texts. Nothing is written.
 */
export default scenarioOf({
  id: 'calendar.task-form-repeat',
  timeoutMs: 10_000,
  async run(ctx) {
    // 3897a: the rules run in the core's cards module.
    await whenCards();
    // 2026-11-04 is a Wednesday.
    const fresh = repeatFromRRule(undefined, '2026-11-04');
    await ctx.step('off', async () => {
      if (fresh.on || repeatToRRule(fresh) !== undefined) throw new Error('a new task repeats without the switch');
      if (fresh.weekdays.join() !== 'WE') throw new Error(`the preset weekday is ${fresh.weekdays.join()}`);
    });
    await ctx.step('weekdays', async () => {
      const rule = repeatToRRule({ ...fresh, on: true, n: 2, weekdays: ['WE', 'MO'] }) ?? '';
      if (!/FREQ=WEEKLY/.test(rule) || !/INTERVAL=2/.test(rule) || !/BYDAY=MO,WE/.test(rule)) throw new Error(`rule ${rule}`);
      const back = repeatFromRRule(rule, '2026-11-04');
      if (!back.on || back.n !== 2 || back.unit !== 'weeks' || back.weekdays.join() !== 'MO,WE') throw new Error(`read back ${JSON.stringify(back)}`);
    });
    await ctx.step('end', async () => {
      const count = repeatFromRRule(repeatToRRule({ ...fresh, on: true, unit: 'days', end: 'count', count: 3 }), '2026-11-04');
      if (count.end !== 'count' || count.count !== 3 || count.unit !== 'days') throw new Error(`count ${JSON.stringify(count)}`);
      const until = repeatFromRRule(repeatToRRule({ ...fresh, on: true, unit: 'months', end: 'until', until: '2027-03-01' }), '2026-11-04');
      if (until.end !== 'until' || until.until !== '2027-03-01') throw new Error(`until ${JSON.stringify(until)}`);
      const t = (k: string) => k;
      if (repeatUntilError({ ...fresh, on: true, end: 'until', until: '2026-11-01' }, '2026-11-04', t, 'before') !== 'before') throw new Error('an end before the due date passes');
    });
    await ctx.step('follow', async () => {
      const moved = repeatFollowAnchor(fresh, '2026-11-04', '2026-11-06');
      if (moved.weekdays.join() !== 'FR') throw new Error(`the preset stays ${moved.weekdays.join()}`);
      const chosen = repeatFollowAnchor({ ...fresh, weekdays: ['MO', 'WE'] }, '2026-11-04', '2026-11-06');
      if (chosen.weekdays.join() !== 'MO,WE') throw new Error('a chosen set of days moved with the date');
    });
    await ctx.step('names', async () => {
      const keys = ['day.taskGroupWhat', 'day.descriptionOptional', 'day.taskCreate', 'day.taskUntitled', 'day.recurEndUntilBeforeDue'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});
