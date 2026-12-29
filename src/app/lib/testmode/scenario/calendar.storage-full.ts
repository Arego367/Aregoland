import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { TASKS_KEY } from '@/app/lib/tasks';
import { dropLocal, localWriteFailure, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { CAL_EVENTS_KEY, TIME_BLOCKS_KEY } from '@/app/lib/calendar-keys';
import { TASK_PLACES_KEY } from '@/app/lib/task-places';
import { REWARD_CONFIG_KEY } from '@/app/lib/task-rewards';
import { dayStorageKeys } from '@/app/lib/day-storage-keys';

/**
 * 4477aeq (card 5, card 0 0.48): the card of the full storage over Alltag.
 * `list` — the core names what Alltag keeps, appointments, tasks, time blocks,
 * the points and „Aufgaben auf einmal" (4477ahg) among it; `state` — a time block the store refuses turns the card on,
 * the next write that goes through turns it off; `short` — with little room
 * below the bar the card is only its title and the button (4477afu). The stored blocks are written
 * as they are, nothing changes; refused in one synchronous moment.
 */
export default scenarioOf({
  id: 'calendar.storage-full',
  texts: {
    title: 'Alltag: Hinweis bei vollem Speicher',
    steps: {
      list: 'Termine, Aufgaben, Zeitblöcke, Punkte und Einstellungen gehören zu dem, was der Hinweis beobachtet',
      state: 'Ein abgelehnter Zeitblock schaltet den Hinweis ein, wieder Platz schaltet ihn aus',
      short: 'Bei wenig Platz stehen nur Titel und Knopf im Hinweis',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { whileStoreRefuses, roomIsBack } = await import('@/app/lib/testmode/full-store-lists-check');
    let keys: string[] = [];
    await ctx.step('list', async () => {
      keys = dayStorageKeys();
      const missing = [CAL_EVENTS_KEY, TASKS_KEY, TIME_BLOCKS_KEY, TASK_PLACES_KEY, REWARD_CONFIG_KEY].filter((k) => !keys.includes(k));
      if (missing.length > 0) throw new Error(`nicht in der Liste: ${missing.join(', ')}`);
    });
    await ctx.step('state', async () => {
      const before = readLocal(TIME_BLOCKS_KEY);
      try {
        whileStoreRefuses(() => { writeLocal(TIME_BLOCKS_KEY, before ?? '[]'); });
        const full = localWriteFailure(...keys);
        if (full !== 'full') throw new Error(`Zeitblöcke abgelehnt, die Karte hört: ${String(full)}`);
        roomIsBack();
        const after = localWriteFailure(...keys);
        if (after !== null) throw new Error(`wieder Platz, die Karte hört noch: ${after}`);
      } finally {
        if (before === null) dropLocal(TIME_BLOCKS_KEY);
      }
    });
    await ctx.step('short', async () => {
      const { storageCardForms } = await import('@/app/lib/testmode/storage-card-check');
      const before = readLocal(TIME_BLOCKS_KEY);
      try {
        whileStoreRefuses(() => { writeLocal(TIME_BLOCKS_KEY, before ?? '[]'); });
        storageCardForms(ctx.signal, keys);
      } finally {
        roomIsBack();
        if (before === null) dropLocal(TIME_BLOCKS_KEY);
      }
    });
  },
});
