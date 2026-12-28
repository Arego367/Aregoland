import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { CalendarEvent } from '@/app/types';
import { resolvePeerName } from '@/app/lib/app-helpers';
import { searchEvents, type EventSearch } from '@/app/lib/event-span';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477hg (card 5 5.22): what the search of Alltag finds, over example
 * appointments only — the web and the native app ask the same rule of the
 * core. Nothing is stored.
 */
export default scenarioOf({
  id: 'calendar.search',
  texts: {
    title: 'Alltag: Suche nach Terminen',
    steps: {
      text: 'Ein Wort aus Titel, Notiz oder Adresse findet den Termin, die Treffer stehen nach Tag',
      range: 'Ein Zeitraum findet auch eine früher begonnene Serie oder Spanne, am ersten Tag darin',
      filters: 'Etikett und eingeladene Person grenzen die Treffer ein',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const ev = (id: string, title: string, date: string, more: Partial<CalendarEvent> = {}): CalendarEvent => ({
      id, title, date, startTime: '10:00', duration: '1h', color: 'blue', reminder: 'none', ...more,
    });
    const someone = (deviceId: string) => ({ deviceId, displayName: resolvePeerName(deviceId), status: 'pending' as const });
    const list = [
      ev('kurs', 'Schwimmkurs', '2026-03-02', { rrule: 'FREQ=WEEKLY', address: 'Badstraße 7', label: 'Sport' }),
      ev('arzt', 'Zahnarzt', '2026-03-20', { note: 'Röntgenbild mitnehmen', invitees: [someone('AC-PRUEF-A')] }),
      ev('reise', 'Reise', '2026-03-08', { endDate: '2026-03-12', duration: 'allday', startTime: '00:00', label: 'Urlaub' }),
      ev('alt', 'Zahnarzt alt', '2026-01-05'),
    ];
    const none: EventSearch = { query: '', from: '', to: '', labels: [], invited: null };
    const found = (ask: Partial<EventSearch>) => searchEvents(list, { ...none, ...ask }).map((h) => `${h.ev.id} ${h.date}`).join(', ');
    const expect = (what: string, ask: Partial<EventSearch>, want: string) => {
      const got = found(ask);
      if (got !== want) throw new Error(`${what}: gefunden „${got || 'nichts'}“ statt „${want || 'nichts'}“`);
    };
    await ctx.step('text', async () => {
      expect('Titel, nach Tag geordnet', { query: ' ZAHNARZT ' }, 'alt 2026-01-05, arzt 2026-03-20');
      expect('Notiz', { query: 'röntgen' }, 'arzt 2026-03-20');
      expect('Adresse', { query: 'badstr' }, 'kurs 2026-03-02');
      expect('ein fremdes Wort', { query: 'Garten' }, '');
      expect('leere Suche', { query: '  ' }, '');
    });
    await ctx.step('range', async () => {
      const week = { from: '2026-03-09', to: '2026-03-15' };
      expect('eine früher begonnene Serie und Spanne', week, 'kurs 2026-03-09, reise 2026-03-09');
      expect('nur „Von“', { query: 'zahnarzt', from: '2026-02-01' }, 'arzt 2026-03-20');
      expect('nur „Bis“', { query: 'zahnarzt', to: '2026-02-01' }, 'alt 2026-01-05');
      expect('„Bis“ vor „Von“', { from: '2026-03-15', to: '2026-03-09' }, '');
    });
    await ctx.step('filters', async () => {
      expect('Etikett', { labels: ['sport'] }, 'kurs 2026-03-02');
      expect('zwei Etiketten', { labels: ['Sport', 'Urlaub'] }, 'kurs 2026-03-02, reise 2026-03-08');
      expect('eingeladene Person', { invited: (id) => id === 'AC-PRUEF-A' }, 'arzt 2026-03-20');
      expect('Person und Text zusammen', { query: 'kurs', invited: (id) => id === 'AC-PRUEF-A' }, '');
    });
  },
});
