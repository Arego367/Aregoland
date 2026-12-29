import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { CALENDAR_EVENTS_KEY, loadCalendarEvents, takeInCalendarEvents } from '@/app/lib/calendar-events-store';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import type { CalendarEvent } from '@/app/types';

/**
 * 4477ahj (card 5 5.19): what a calendar file brings is taken into the stored
 * calendar, the same core action for the web and the Android page. `fresh` —
 * new entries stand beside what was there; `again` — one that is there already
 * gets the file's title and time and keeps its colour and reminders;
 * `unreadable` — a stored calendar that does not read is left as it is. The
 * core is asked directly, so nothing is announced and nothing goes to the
 * other devices; the calendar is put back as it was.
 */
export default scenarioOf({
  id: 'calendar.file-take-in',
  texts: {
    title: 'Termine aus einer Kalender-Datei übernehmen',
    steps: {
      fresh: 'Neue Termine stehen neben den vorhandenen',
      again: 'Ein vorhandener behält Farbe und Erinnerungen',
      unreadable: 'Ein unlesbarer Kalender wird nie überschrieben',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const kept = readLocal(CALENDAR_EVENTS_KEY);
    const made = (id: string, title: string, more: Partial<CalendarEvent> = {}) =>
      ({ id, title, date: '2031-05-06', startTime: '18:00', duration: '1h', color: 'blue', reminder: 'none', reminders: [], ...more }) as CalendarEvent;
    const mine = made('testlauf-datei-a', 'Alt', { color: 'purple', reminders: [{ preset: '10min' }] as CalendarEvent['reminders'] });
    try {
      writeLocal(CALENDAR_EVENTS_KEY, JSON.stringify([mine]));
      await ctx.step('fresh', async () => {
        const done = takeInCalendarEvents([made('testlauf-datei-b', 'Neu B')]);
        if (done?.map((d) => `${d.ev.id}/${d.kind}`).join() !== 'testlauf-datei-b/add') throw new Error(`übernommen: ${JSON.stringify(done)}`);
        const ids = loadCalendarEvents().map((e) => e.id).join();
        if (ids !== 'testlauf-datei-a,testlauf-datei-b') throw new Error(`im Kalender stehen ${ids}`);
        if (!done[0].ev.updatedAt) throw new Error('der Zeitstempel für die eigenen Geräte fehlt');
      });
      await ctx.step('again', async () => {
        const done = takeInCalendarEvents([made('testlauf-datei-a', 'Neu A', { startTime: '19:30' })]);
        if (done?.map((d) => d.kind).join() !== 'update') throw new Error(`übernommen: ${JSON.stringify(done)}`);
        const all = loadCalendarEvents();
        const now = all.find((e) => e.id === 'testlauf-datei-a');
        if (all.length !== 2) throw new Error(`${all.length} statt 2 Termine`);
        if (now?.title !== 'Neu A' || now.startTime !== '19:30') throw new Error(`Titel oder Zeit nicht ersetzt: ${JSON.stringify(now)}`);
        if (now.color !== 'purple' || now.reminders?.length !== 1) throw new Error(`Farbe oder Erinnerung verloren: ${JSON.stringify(now)}`);
      });
      await ctx.step('unreadable', async () => {
        writeLocal(CALENDAR_EVENTS_KEY, '{kaputt');
        if (takeInCalendarEvents([made('testlauf-datei-c', 'Neu C')]) !== null) throw new Error('trotz unlesbarem Kalender wurde übernommen');
        if (readLocal(CALENDAR_EVENTS_KEY) !== '{kaputt') throw new Error('der unlesbare Kalender wurde überschrieben');
      });
    } finally {
      if (kept === null) dropLocal(CALENDAR_EVENTS_KEY);
      else writeLocal(CALENDAR_EVENTS_KEY, kept);
    }
  },
});
