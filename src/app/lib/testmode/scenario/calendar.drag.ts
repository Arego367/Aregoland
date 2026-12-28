import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { CalendarEvent } from '@/app/types';
import { draggedEvent, draggedTo } from '@/app/lib/rrule-split';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477acm (card 5 5.35): an appointment dragged in „Woche" — where its
 * occurrence goes, that nothing happens where nothing changes, and what is
 * saved for each scope of a series. The web and the native app ask the same
 * rule of the core. Example appointments only, nothing is stored.
 */
export default scenarioOf({
  id: 'calendar.drag',
  texts: {
    title: 'Alltag: Termine in der Woche verschieben',
    steps: {
      target: 'Ein gezogener Termin rückt um genau den Weg, eine Spanne behält ihre Länge, an gleicher Stelle passiert nichts',
      series: 'Eine Serie fragt nach dem Umfang, und jeder Umfang verschiebt genau das Gewählte',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const ev = (more: Partial<CalendarEvent> = {}): CalendarEvent => ({
      id: 'zug', title: 'zug', date: '2020-03-10', startTime: '10:15', duration: '1h', color: 'blue', reminder: 'none', ...more,
    });
    const same = (what: string, got: unknown, want: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} statt ${JSON.stringify(want)}`);
    };
    const drop = (e: CalendarEvent, pieceDate: string, toDate: string, startMin: number, pieceStartTime = e.startTime) => {
      const to = draggedTo(e, { pieceDate, pieceStartTime }, { toDate, startMin });
      return to && [to.instanceDate, to.date, to.startTime, to.asks];
    };
    const saved = (e: CalendarEvent, pieceDate: string, toDate: string, startMin: number, scope?: 'one' | 'future' | 'all') => {
      const to = draggedTo(e, { pieceDate, pieceStartTime: e.startTime }, { toDate, startMin });
      if (!to) throw new Error('der Zug verschob nichts');
      const r = draggedEvent(e, to, scope);
      return [r.event.date, r.event.endDate ?? null, r.event.startTime, r.event.rrule ?? null, r.event.exdates ?? null, r.scope ?? null, r.instanceDate ?? null, r.originalMasterId ?? null];
    };
    await ctx.step('target', async () => {
      same('anderer Tag, andere Zeit', drop(ev(), '2020-03-10', '2020-03-12', 9 * 60), ['2020-03-10', '2020-03-12', '09:00', false]);
      same('gleiche Stelle', drop(ev(), '2020-03-10', '2020-03-10', 10 * 60 + 15), null);
      same('am zweiten Tag gezogen', drop(ev({ endDate: '2020-03-12' }), '2020-03-11', '2020-03-14', 10 * 60 + 45), ['2020-03-10', '2020-03-13', '10:45', false]);
      const night = ev({ startTime: '22:00', duration: 'custom', customDurationMinutes: 240 });
      same('das Stück nach Mitternacht', drop(night, '2020-03-11', '2020-03-11', 60, '00:00'), ['2020-03-10', '2020-03-10', '23:00', false]);
      same('über die Tagesgrenze', drop(night, '2020-03-11', '2020-03-11', 180, '00:00'), ['2020-03-10', '2020-03-11', '01:00', false]);
      same('die Spanne wandert mit', saved(ev({ endDate: '2020-03-12' }), '2020-03-10', '2020-03-30', 480), ['2020-03-30', '2020-04-01', '08:00', null, null, null, null, null]);
    });
    await ctx.step('series', async () => {
      const series = ev({ rrule: 'FREQ=WEEKLY;BYDAY=TU', exdates: ['2020-03-24'] });
      same('das erste Vorkommen fragt auch', drop(series, '2020-03-10', '2020-03-11', 600), ['2020-03-10', '2020-03-11', '10:00', true]);
      same('gleiche Stelle fragt nicht', drop(series, '2020-03-17', '2020-03-17', 615), null);
      same('nur dieser', saved(series, '2020-03-17', '2020-03-18', 600, 'one'), ['2020-03-18', null, '10:00', null, null, 'one', '2020-03-17', 'zug']);
      same('dieser und alle folgenden', saved(series, '2020-03-17', '2020-03-18', 600, 'future'), ['2020-03-18', null, '10:00', 'FREQ=WEEKLY;BYDAY=TU', null, 'future', '2020-03-17', 'zug']);
      same('alle', saved(series, '2020-03-17', '2020-03-18', 600, 'all'), ['2020-03-11', null, '10:00', 'FREQ=WEEKLY;BYDAY=WE', ['2020-03-25'], null, null, null]);
      same('alle, nur die Zeit', saved(series, '2020-03-17', '2020-03-17', 600, 'all'), ['2020-03-10', null, '10:00', 'FREQ=WEEKLY;BYDAY=TU', ['2020-03-24'], null, null, null]);
    });
  },
});
