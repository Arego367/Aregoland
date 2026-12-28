import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { CalendarEvent } from '@/app/types';
import { expandRecurrence } from '@/app/lib/rrule';
import { splitSeriesAt } from '@/app/lib/rrule-split';
import { buildDayMap, eventSegments, MAX_SPAN_DAYS } from '@/app/lib/event-span';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 3770 (card 5.5 / 5.5.1 / 5.25 / 5.26): card 5's occurrence model runs in the
 * core's cards module — on which days a series shows, how „Diesen und alle
 * zukünftigen" cuts it, and an appointment's pieces per day, with the cap that
 * keeps an endless „Eigene" duration from running the page out of memory.
 * Example appointments only: nothing is saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.series',
  texts: {
    title: 'Serien und Tagesstücke',
    steps: {
      expand: 'Wöchentliche Serie steht an ihren Tagen',
      split: '„Diesen und alle zukünftigen“ teilt die Serie',
      span: '48 Stunden ab 20 Uhr liegen auf drei Tagen',
      cap: 'Endlose Dauer bleibt bei 3.660 Tagen stehen',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const days = (from: string, rrule: string) => expandRecurrence(from, rrule, '2026-11-01', '2026-12-31').join();
    await ctx.step('expand', async () => {
      const got = days('2026-11-02', 'FREQ=WEEKLY;UNTIL=20261130');
      if (got !== '2026-11-02,2026-11-09,2026-11-16,2026-11-23,2026-11-30') throw new Error(`weekly series shows on ${got}`);
    });
    await ctx.step('split', async () => {
      const master = {
        id: 'testlauf-serie', title: 'Serie', date: '2026-11-02', startTime: '10:00', duration: '1h',
        reminder: 'none', reminders: [], color: 'blue', rrule: 'FREQ=WEEKLY;COUNT=5',
      } as CalendarEvent;
      const { head, tail } = splitSeriesAt(master, '2026-11-16', { ...master, title: 'Serie neu', date: '2026-11-16' }, 'testlauf-serie-2');
      if (!head?.rrule || !tail.rrule) throw new Error('the cut series lost a part');
      const before = days(head.date, head.rrule);
      const after = days(tail.date, tail.rrule);
      if (before !== '2026-11-02,2026-11-09') throw new Error(`the old part shows on ${before}`);
      if (after !== '2026-11-16,2026-11-23,2026-11-30' || tail.id !== 'testlauf-serie-2' || tail.title !== 'Serie neu') {
        throw new Error(`the new part (${tail.id}, ${tail.title}) shows on ${after}`);
      }
    });
    await ctx.step('span', async () => {
      const got = eventSegments({ date: '2026-11-02', startTime: '20:00', duration: 'custom', customDurationMinutes: 2880 })
        .map((s) => `${s.date} ${s.startMin}-${s.endMin}`).join();
      if (got !== '2026-11-02 1200-1440,2026-11-03 0-1440,2026-11-04 0-1200') throw new Error(`48 hours from 20:00 give ${got}`);
      // 4477agp: a skipped first day stays free, also when the view asks for that day alone.
      const skipping = {
        id: 'testlauf-tage', title: 'Tage', date: '2026-11-02', endDate: '2026-11-04', startTime: '09:00', duration: '1h',
        reminder: 'none', reminders: [], color: 'blue', skipDays: ['2026-11-02'],
      } as CalendarEvent;
      const on = (from: string, to: string) => [...buildDayMap([{ list: [skipping], expand: true }], from, to).keys()].join();
      if (on('2026-11-02', '2026-11-02') !== '') throw new Error('an appointment stands on its skipped first day');
      if (on('2026-11-02', '2026-11-04') !== '2026-11-03,2026-11-04') throw new Error(`with a skipped first day it stands on ${on('2026-11-02', '2026-11-04')}`);
    });
    await ctx.step('cap', async () => {
      const pieces = eventSegments({ date: '2026-11-02', startTime: '20:00', duration: 'custom', customDurationMinutes: Infinity });
      if (pieces.length !== MAX_SPAN_DAYS) throw new Error(`an endless duration gives ${pieces.length} pieces, not ${MAX_SPAN_DAYS}`);
    });
  },
});
