import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay, askDay } from '@/app/lib/day-core';
import { loadDayLayout, type BirthdaysChange } from '@/app/lib/day-layout';

/**
 * 4477ahe (card 5 5.71): the reminders that hold for every birthday, changed
 * one at a time in the core, the same action the web page and the Android page
 * use. `add` — a new one stands at one day before, a sixth is not taken;
 * `change` — number and unit change alone, a number outside 1–99 or an unknown
 * unit leaves the reminder; `remove` — only the meant one goes; `show` — the
 * switch leaves the reminders. The core is asked directly, without the page's
 * change event, so nothing goes to the other devices; the stored setting is
 * put back at the end.
 */
export default scenarioOf({
  id: 'calendar.birthday-reminders',
  texts: {
    title: 'Erinnerungen an Geburtstage einstellen',
    steps: {
      add: 'Höchstens fünf Erinnerungen',
      change: 'Zahl und Einheit einzeln ändern',
      remove: 'Nur die gemeinte Erinnerung entfernen',
      show: 'Geburtstage aus und wieder an',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const before = loadDayLayout();
    const read = () => askDay<{ show: boolean; reminders: { count: number; unit: string }[]; more: boolean }>('layout', 'birthdays', {});
    const said = () => read().reminders.map((r) => `${r.count} ${r.unit}`).join(', ');
    const change = (set: BirthdaysChange | Record<string, unknown>) => { actDay('layout', 'birthdays', { set }); return said(); };
    const want = (what: string, is: string, should: string) => {
      if (is !== should) throw new Error(`${what}: „${is}“ statt „${should}“`);
    };
    try {
      actDay('layout', 'save', { value: { ...before, birthdays: { show: true, reminders: [{ count: 2, unit: 'weeks' }] } } });
      await ctx.step('add', async () => {
        want('eine dazu', change({ add: true }), '2 weeks, 1 days');
        for (let i = 0; i < 3; i++) {
          if (!read().more) throw new Error(`bei ${read().reminders.length} Erinnerungen geht angeblich keine weitere`);
          change({ add: true });
        }
        if (read().more) throw new Error('bei fünf Erinnerungen geht angeblich noch eine');
        want('eine sechste', change({ add: true }), '2 weeks, 1 days, 1 days, 1 days, 1 days');
      });
      await ctx.step('change', async () => {
        want('Zahl', change({ at: 1, count: 3 }), '2 weeks, 3 days, 1 days, 1 days, 1 days');
        want('Einheit', change({ at: 1, unit: 'months' }), '2 weeks, 3 months, 1 days, 1 days, 1 days');
        for (const set of [{ at: 1, count: 0 }, { at: 1, count: 100 }, { at: 1, unit: 'years' }, { at: 7, count: 4 }]) {
          want(JSON.stringify(set), change(set), '2 weeks, 3 months, 1 days, 1 days, 1 days');
        }
      });
      await ctx.step('remove', async () => {
        want('die erste weg', change({ at: 0, remove: true }), '3 months, 1 days, 1 days, 1 days');
        want('eine, die es nicht gibt', change({ at: 4, remove: true }), '3 months, 1 days, 1 days, 1 days');
        for (let i = 0; i < 4; i++) change({ at: 0, remove: true });
        want('alle weg', said(), '');
      });
      await ctx.step('show', async () => {
        change({ add: true });
        want('aus', change({ show: false }), '1 days');
        if (read().show) throw new Error('ausgeschaltet, liest sich aber an');
        change({ show: true });
        if (!read().show) throw new Error('eingeschaltet, liest sich aber aus');
        const now = loadDayLayout();
        if (JSON.stringify({ ...now, birthdays: 0 }) !== JSON.stringify({ ...before, birthdays: 0 })) throw new Error('die Geburtstage haben andere Einstellungen von Alltag mit geändert');
      });
    } finally {
      actDay('layout', 'save', { value: before });
    }
  },
});
