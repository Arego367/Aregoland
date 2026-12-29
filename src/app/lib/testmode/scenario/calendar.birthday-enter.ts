import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay } from '@/app/lib/day-core';
import { loadDayLayout } from '@/app/lib/day-layout';
import { loadOwnBirthdays, shownBirthdays } from '@/app/lib/calendar-birthday-sources';
import type { CalendarBirthday } from '@/app/types';

/**
 * 4477ahf (card 5 5.11, 5.71): a birthday entered by hand, the same core
 * action for the web page and the Android page. `refused` — without a name or
 * with a day there is none nothing is entered, and the answer says which;
 * `enter` — „29.02." without and „5.3.1948" with a year stand as typed;
 * `off` — birthdays switched off, the list still has them, Alltag does not;
 * `remove` — only the meant one goes. The core is asked directly, so nothing
 * goes to the other devices; the examples and the switch are put back.
 */
export default scenarioOf({
  id: 'calendar.birthday-enter',
  texts: {
    title: 'Geburtstag selbst eintragen',
    steps: {
      refused: 'Ohne Namen oder mit unmöglichem Tag wird nichts eingetragen',
      enter: 'Mit und ohne Jahr eintragen',
      off: 'Ausgeschaltet bleibt die Liste stehen',
      remove: 'Nur den gemeinten löschen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const layout = loadDayLayout();
    const before = loadOwnBirthdays().length;
    const ids = ['testlauf-bd-a', 'testlauf-bd-b'];
    const enter = (name: string, typed: string, id: string) =>
      actDay<{ birthday?: CalendarBirthday; problem?: string }>('birthdays', 'enter', { name, typed, id, updatedAt: new Date().toISOString() });
    const mine = () => loadOwnBirthdays().filter((b) => ids.includes(b.id));
    try {
      await ctx.step('refused', async () => {
        for (const [name, typed, want] of [['  ', '01.02.', 'name'], ['Testlauf', '31.02.', 'date'], ['Testlauf', '29.02.2023', 'date'], ['Testlauf', '3102', 'date'], ['Testlauf', '', 'date']] as const) {
          const done = enter(name, typed, ids[0]);
          if (done.problem !== want) throw new Error(`„${name}“ am „${typed}“: ${JSON.stringify(done)} statt ${want}`);
        }
        if (loadOwnBirthdays().length !== before) throw new Error('trotz Ablehnung steht ein Geburtstag mehr in der Liste');
      });
      await ctx.step('enter', async () => {
        // The digit keyboard of a phone may have no point.
        for (const [typed, want] of [['2902', '02-29/'], ['05031948', '03-05/1948']] as const) {
          enter('Testlauf A', typed, ids[0]);
          const now = mine().map((x) => `${x.date}/${x.year ?? ''}`).join();
          if (now !== want) throw new Error(`„${typed}“ ohne Punkte: ${now} statt ${want}`);
          actDay('birthdays', 'remove', { id: ids[0] });
        }
        enter(' Testlauf A ', '29.02.', ids[0]);
        enter('Testlauf B', ' 5.3.1948 ', ids[1]);
        const [a, b] = ids.map((id) => mine().find((x) => x.id === id));
        if (a?.name !== 'Testlauf A' || a.date !== '02-29' || a.year !== undefined) throw new Error(`ohne Jahr: ${JSON.stringify(a)}`);
        if (b?.name !== 'Testlauf B' || b.date !== '03-05' || b.year !== 1948) throw new Error(`mit Jahr: ${JSON.stringify(b)}`);
      });
      await ctx.step('off', async () => {
        actDay('layout', 'birthdays', { set: { show: false } });
        if (mine().length !== 2) throw new Error(`ausgeschaltet stehen ${mine().length} statt 2 in der Liste`);
        if (shownBirthdays().length) throw new Error('ausgeschaltet zeigt Alltag noch Geburtstage');
        actDay('layout', 'birthdays', { set: { show: true } });
        if (shownBirthdays().filter((b) => ids.includes(b.id)).length !== 2) throw new Error('eingeschaltet fehlen sie in Alltag');
      });
      await ctx.step('remove', async () => {
        actDay('birthdays', 'remove', { id: ids[0] });
        if (mine().map((b) => b.id).join() !== ids[1]) throw new Error(`nach dem Löschen stehen ${mine().map((b) => b.name).join(', ') || 'keine'}`);
      });
    } finally {
      for (const id of ids) actDay('birthdays', 'remove', { id });
      actDay('layout', 'save', { value: layout });
    }
  },
});
