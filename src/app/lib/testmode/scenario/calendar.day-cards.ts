import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay, askDay } from '@/app/lib/day-core';
import { DAY_LAYOUT_KEY, type DayCardKey, type DayCardState, type DayLayout, shownDayCards } from '@/app/lib/day-layout';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';

/**
 * 4477ahh (card 5 5.71, 5.61): the cards of Einstellungen › Alltag ›
 * Tagesansicht and „Kochen nutzen", the same core questions for the web page
 * and the Android page. `state` — one card set, the others stay; `order` —
 * the last row put first and back; `hidden` — without a linked child its card
 * is no row, and a move over its place leaves it where it is stored between
 * the others; `allOff` — every row off leaves „Tag" no card, so it shows its
 * hint, although the children's card is stored as on; `cooking` — each switch alone. The core is asked directly, so
 * nothing goes to the other devices; the setting is put back.
 */
export default scenarioOf({
  id: 'calendar.day-cards',
  texts: {
    title: 'Karten der Tagesansicht und Kochen',
    steps: {
      state: 'Eine Karte auf Aus, Zu und Offen',
      order: 'Reihenfolge ändern',
      hidden: 'Ohne Kind keine Kinder-Karte',
      allOff: 'Alle Karten aus: „Tag“ zeigt den Hinweis',
      cooking: 'Kochen: jeder Schalter für sich',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const kept = readLocal(DAY_LAYOUT_KEY);
    const rows = (children: boolean) => askDay<Array<{ key: DayCardKey; state: DayCardState }>>('layout', 'cards', { children });
    const keys = (children: boolean) => rows(children).map((r) => r.key).join();
    const order = () => askDay<DayLayout>('layout', 'load', {}).order.join();
    const place = (key: DayCardKey, to: number, children: boolean) => actDay<DayLayout>('layout', 'placeCard', { key, to, children });
    try {
      actDay('layout', 'save', { value: { order: ['events', 'meals', 'fromSpaces', 'children', 'tasks', 'lists'] } });
      await ctx.step('state', async () => {
        const others = rows(true).filter((r) => r.key !== 'meals').map((r) => r.state).join();
        for (const state of ['off', 'closed', 'open'] as const) {
          actDay('layout', 'setCard', { key: 'meals', state });
          const now = rows(true);
          if (now.find((r) => r.key === 'meals')?.state !== state) throw new Error(`„Essen“ steht nicht auf ${state}`);
          if (now.filter((r) => r.key !== 'meals').map((r) => r.state).join() !== others) throw new Error('eine andere Karte hat sich mitgeändert');
        }
      });
      await ctx.step('order', async () => {
        const before = order();
        place('lists', 0, true);
        if (keys(true) !== 'lists,events,meals,children,tasks') throw new Error(`Listen nach oben: ${keys(true)}`);
        place('lists', 4, true);
        if (order() !== before) throw new Error(`zurück nach unten: ${order()} statt ${before}`);
      });
      await ctx.step('hidden', async () => {
        if (keys(false) !== 'events,meals,tasks,lists') throw new Error(`ohne Kind stehen ${keys(false)}`);
        place('tasks', 1, false);
        if (keys(false) !== 'events,tasks,meals,lists') throw new Error(`Aufgaben vor Essen: ${keys(false)}`);
        if (order() !== 'events,tasks,meals,fromSpaces,children,lists') throw new Error(`gespeichert: ${order()}`);
        place('events', 9, false);
        if (keys(false) !== 'events,tasks,meals,lists') throw new Error('ein Platz, den es nicht gibt, hat etwas verschoben');
      });
      await ctx.step('allOff', async () => {
        for (const { key } of rows(false)) actDay('layout', 'setCard', { key, state: 'off' });
        if (shownDayCards(false).length) throw new Error(`alles aus, „Tag“ zeigt noch ${shownDayCards(false).join()}`);
        if (shownDayCards(true).join() !== 'children') throw new Error(`mit Kind bleibt nicht nur dessen Karte: ${shownDayCards(true).join()}`);
      });
      await ctx.step('cooking', async () => {
        const set = (change: Partial<DayLayout['cooking']>) => actDay<DayLayout>('layout', 'cooking', { set: change }).cooking;
        const said = (c: DayLayout['cooking']) => `${c.use}/${c.suggest}/${c.shop}`;
        for (const [change, want] of [[{ use: true, suggest: true, shop: true }, 'true/true/true'], [{ suggest: false }, 'true/false/true'], [{ use: false }, 'false/false/true'], [{ use: true }, 'true/false/true']] as const) {
          const now = said(set(change));
          if (now !== want) throw new Error(`nach ${JSON.stringify(change)}: ${now} statt ${want}`);
        }
      });
    } finally {
      if (kept === null) dropLocal(DAY_LAYOUT_KEY);
      else writeLocal(DAY_LAYOUT_KEY, kept);
    }
  },
});
