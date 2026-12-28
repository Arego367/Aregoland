import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { mergeReimportedEvent, parseIcsDetailed } from '@/app/lib/ics-import';
import { generateIcs, PERSONAL_LAYER_ID } from '@/app/lib/ics-export';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4022 (card 5 5.19, 5.42, 5.77): .ics import and export on the core's cards
 * module — a foreign file's series keeps its rule beside a changed occurrence,
 * a cancelled series stays out, a UTC time lands on this device's clock; a
 * re-import keeps the person's colour and reminders; the export shows a
 * shielded series only as busy blocks, lets no title inject a line and folds
 * at 75 octets. Pure: made-up files and appointments, nothing is imported,
 * nothing downloaded, nothing of the person's read or written.
 */
export default scenarioOf({
  id: 'calendar.ics-core',
  texts: {
    title: '.ics: Einlesen und Ausgeben',
    steps: {
      import: 'Eine Kalender-Datei wird richtig eingelesen',
      reimport: 'Erneutes Einlesen behält Farbe und Erinnerungen',
      export: 'Die Ausgabe verrät nichts Abgeschirmtes',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const uid = `testlauf-${newNonce()}`;
    const lines = (...l: string[]) => l.join('\r\n') + '\r\n';
    await ctx.step('import', async () => {
      const text = lines(
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT', `UID:${uid}`, 'DTSTART:20261005T180000', 'DTEND:20261005T190000', 'RRULE:FREQ=WEEKLY;BYDAY=MO', 'SUMMARY:Training', 'END:VEVENT',
        'BEGIN:VEVENT', `UID:${uid}`, 'RECURRENCE-ID:20261012T180000', 'DTSTART:20261013T190000', 'SUMMARY:Training verschoben', 'END:VEVENT',
        'BEGIN:VEVENT', `UID:${uid}`, 'RECURRENCE-ID:20261019T180000', 'STATUS:CANCELLED', 'DTSTART:20261019T180000', 'END:VEVENT',
        'BEGIN:VEVENT', `UID:${uid}-weg`, 'STATUS:CANCELLED', 'DTSTART:20261006T100000', 'SUMMARY:Abgesagt', 'END:VEVENT',
        'BEGIN:VEVENT', 'DTSTART:20260803T070000Z', 'DTEND:20260803T073000Z', 'SUMMARY:Ohne UID', 'END:VEVENT',
        'END:VCALENDAR',
      );
      const { events } = parseIcsDetailed(text, { untitled: 'Ohne Titel' });
      const byId = new Map(events.map((e) => [e.id, e]));
      const series = byId.get(`ics:${uid}`);
      if (!series || series.rrule !== 'FREQ=WEEKLY;BYDAY=MO') throw new Error('the series lost its rule');
      if ((series.exdates ?? []).join(',') !== '2026-10-12,2026-10-19') throw new Error(`the series leaves out ${(series.exdates ?? []).join(',') || 'nothing'}`);
      const moved = byId.get(`ics:${uid}@20261012`);
      if (!moved || moved.date !== '2026-10-13' || moved.rrule) throw new Error('the changed occurrence is missing or carries a rule');
      if (events.some((e) => e.title === 'Abgesagt')) throw new Error('a cancelled series was imported');
      const loose = events.find((e) => e.title === 'Ohne UID');
      if (!loose || loose.id === 'ics:' || !loose.id.startsWith('ics:')) throw new Error('an event without UID got no fresh id');
      const local = new Date(Date.UTC(2026, 7, 3, 7, 0));
      const want = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
      if (loose.startTime !== want) throw new Error(`a UTC time reads ${loose.startTime}, not ${want}`);
      if (events.length !== 3) throw new Error(`${events.length} entries instead of 3`);
    });
    await ctx.step('reimport', async () => {
      const mine = { id: `ics:${uid}`, title: 'Alt', date: '2026-10-05', startTime: '18:00', duration: '1h', endDate: '2026-10-06', color: 'purple', reminder: 'none', reminders: [{ preset: '10min' }] } as never;
      const file = { id: `ics:${uid}`, title: 'Neu', date: '2026-10-05', startTime: '18:00', duration: '1h', color: 'blue', reminder: 'none', reminders: [] } as never;
      const merged = mergeReimportedEvent(mine, file) as unknown as Record<string, unknown>;
      if (merged.title !== 'Neu') throw new Error('the re-import kept the old title');
      if (merged.color !== 'purple') throw new Error(`the colour became ${String(merged.color)}`);
      if (JSON.stringify(merged.reminders) !== '[{"preset":"10min"}]') throw new Error('the reminders were replaced');
      if ('endDate' in merged) throw new Error('a field the file no longer has stayed');
    });
    await ctx.step('export', async () => {
      const text = generateIcs({
        ownEvents: [
          { id: `${uid}-geheim`, title: 'Therapie', address: 'Praxis', date: '2026-10-05', startTime: '18:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue', rrule: 'FREQ=WEEKLY;BYDAY=MO', shielded: true },
          { id: `${uid}-titel`, title: 'A\r\nATTENDEE:mailto:x@y', date: '2026-10-07', startTime: '09:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue', note: 'ä'.repeat(80) },
        ] as never,
        spaceEvents: [], birthdays: [], blocks: [],
        contentTypes: new Set(['events']), selectedLayerIds: new Set([PERSONAL_LAYER_ID]),
        rangeStart: '2026-10-01', rangeEnd: '2026-10-31',
      });
      const rows = text.split('\r\n');
      if (text.includes('Therapie') || text.includes('Praxis')) throw new Error('a shielded appointment showed its content');
      if (rows.some((r) => r.startsWith('RRULE:FREQ=WEEKLY'))) throw new Error('a shielded series showed its pattern');
      if (text.split('BEGIN:VEVENT').length - 1 !== 5) throw new Error(`${text.split('BEGIN:VEVENT').length - 1} entries instead of 5`);
      if (rows.some((r) => r.startsWith('ATTENDEE'))) throw new Error('a title injected a line');
      if (rows.some((r) => new TextEncoder().encode(r).length > 75)) throw new Error('a line is longer than 75 octets');
      const birthday = generateIcs({
        ownEvents: [], spaceEvents: [], birthdays: [{ id: uid, name: 'Leo', date: '02-29', year: 2003 }] as never, blocks: [],
        contentTypes: new Set(['birthdays']), selectedLayerIds: new Set([PERSONAL_LAYER_ID]),
        rangeStart: '2027-01-01', rangeEnd: '2027-03-31',
      }).split('\r\n');
      if (!birthday.includes('RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1')) throw new Error('the 29 February birthday has no rule for common years');
    });
  },
});
