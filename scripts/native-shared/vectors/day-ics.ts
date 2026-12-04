/**
 * Day .ics vectors (N2, card 5 part 5, cover 4022; card 5 5.19, 5.42, 992c,
 * 2944b #2/#3/#10/#11/#16/#17/#18, 166): .ics import and export, written by
 * the web app's own functions (`ics-parse.ts`, `ics-import.ts`,
 * `ics-export.ts`) —
 *
 *   * the reader: a date or date-time (UTC to local time, invalid days), a
 *     duration, whole files in the forms Google, Outlook and Apple write
 *     (folded lines, escapes, quoted parameters, an alarm inside the event,
 *     a duration before the start, exceptions over several lines, changed
 *     and cancelled occurrences), broken lines skipped, no calendar refused;
 *   * the import: the appointment records an .ics file gives (series with a
 *     changed or cancelled occurrence, a cancelled series, events without UID
 *     and their fresh ids, all-day and continuous spans, the clock change,
 *     the durations), and a re-import's merge;
 *   * the export: the file the own calendar gives (appointments single,
 *     all-day, recurring, shielded, daily windows over several days,
 *     continuous, skipped days; the houses' events; birthdays incl. 29
 *     February; time blocks with exceptions and substitutes; the layer and
 *     content choice; escapes, folding and an RRULE that would inject lines);
 *   * the export window's presets.
 *
 * Local time is Europe/Berlin (the clock goes back on 25.10.2026). Each case
 * is the adapter's call — question `q`, the argument text `a` (`day-core.ts`
 * marks; `zone` = the device's offsets, see `local-zone.ts`) — with the web
 * answer `ret` (`{"throws": "TypeError"}` for a TypeError, `{"throws":
 * "Error"}` where the file was no calendar). A fresh random id of the import
 * is `ics:` + {@link FRESH}.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_ics.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Case { q: string; a: string; ret: string }

const j = (v: unknown) => JSON.stringify(v);
export const FRESH = '00000000-0000-4000-8000-000000000000';

function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

/** Real files have CRLF line ends. */
const ics = (body: string) => body.trim().split('\n').map((l) => l.replace(/\s+$/, '')).join('\r\n') + '\r\n';
const cal = (...events: string[]) => ics(`BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Test//EN\n${events.join('\n')}\nEND:VCALENDAR`);
const vevent = (lines: string) => `BEGIN:VEVENT\n${lines.trim()}\nEND:VEVENT`;

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-ics-vectors');
  const restoreClock = installClock();
  const realUuid = crypto.randomUUID.bind(crypto);
  (crypto as { randomUUID: () => string }).randomUUID = () => FRESH;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const { icsZoneTable } = await import('../../../src/app/lib/local-zone');
    const P = await import('../../../src/app/lib/ics-parse');
    const I = await import('../../../src/app/lib/ics-import');
    const X = await import('../../../src/app/lib/ics-export');

    // The zone where a text names UTC times — as the adapter measures it
    // (the core's `instants`: every YYYYMMDDTHHMMSSZ in the text).
    const zoneFor = (text: unknown): unknown[] => {
      if (typeof text !== 'string') return [];
      let lo = Infinity;
      let hi = -Infinity;
      for (const m of text.matchAll(/(\d{4})(\d{2})(\d{2})[Tt](\d{2})(\d{2})\d{2}[Zz]/g)) {
        const d = new Date(0);
        d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        d.setUTCHours(Number(m[4]), Number(m[5]), 0, 0);
        const t = d.getTime();
        if (Number.isFinite(t)) { lo = Math.min(lo, t); hi = Math.max(hi, t); }
      }
      return lo <= hi ? icsZoneTable(lo, hi) : [];
    };
    const cases: Case[] = [];
    const ret = (call: () => unknown): string => {
      try { return dayText({ v: call() }); } catch (e) {
        if (e instanceof TypeError) return j({ throws: 'TypeError' });
        if (e instanceof Error && e.message === 'Keine iCalendar-Datei') return j({ throws: 'Error' });
        throw e;
      }
    };
    const q = (name: string, args: Rec, call: () => unknown) => { cases.push({ q: name, a: dayText(args), ret: ret(call) }); };

    // ── the reader: times and durations ─────────────────────────────────────
    for (const [value, forceDate] of [
      ['20260811', false], ['20260811T101500', false], ['20260811T101500Z', false], ['20261231T233000Z', false],
      ['20261025T003000Z', false], ['20261025T013000Z', false], ['20260329T010000Z', false], ['20260231', false],
      ['20260830T120000;TZID', false], [' 20260811 ', false], ['20260811t101500z', false], ['20260811T236000', false],
      ['20260811T235960', false], ['20261231T235960Z', false], ['20260811T101500Z', true], ['20280229', false],
      ['20270229', false], ['00010101T000000Z', false], ['20261301', false], ['20260800', false], ['abc', false], ['', false],
      ['2026081', false], ['20260811T1015', false], ['20260811T101500ZZ', false], ['２０２６０８１１', false],
    ] as Array<[string, boolean]>) {
      q('time', { value, forceDate, zone: zoneFor(value) }, () => P.parseIcsTime(value, forceDate));
    }
    q('time', { value: 5, forceDate: false, zone: [] }, () => P.parseIcsTime(5 as never));
    for (const value of ['P1W', 'P2DT3H', 'PT1H30M', '-PT15M', '+P1D', 'P', 'PT', 'P1DT', 'Quatsch', 'P1H', ' PT5M ', 'P0D', '-P0D', 'P1W2D', 'PT1S', 'P1D1W', 'PT1M1H', 'P99999999999999999999D', 'p1d']) {
      q('duration', { value }, () => P.parseIcsDuration(value));
    }

    // ── the reader: files ───────────────────────────────────────────────────
    const google = cal(vevent(`
DTSTART;TZID=Europe/Berlin:20260812T140000
DTEND;TZID=Europe/Berlin:20260812T150000
DTSTAMP:20260811T090000Z
UID:abc123@google.com
SUMMARY:Zahnarzt
DESCRIPTION:Bitte Karte mitbringen\\nund pünktlich sein\\, danke
LOCATION:Hauptstr. 5\\; 2. OG
STATUS:CONFIRMED`));
    const folded = cal(vevent(`
UID:fold-1
DTSTART:20260901T090000
DTEND:20260901T100000
SUMMARY:Ein sehr langer Titel\, der umgebrochen
  wurde von Outlook
DESCRIPTION:Zeile eins\\nZeile zwei\\\\Rückstrich \\x unbekannt\\
\tweiter mit Tab`));
    const alarm = cal(vevent(`
UID:alarm-1
DTSTART:20261001T080000
DURATION:PT45M
DESCRIPTION:Termin-Text
BEGIN:VALARM
ACTION:DISPLAY
DESCRIPTION:Wecker-Text
TRIGGER:-PT15M
BEGIN:X-NESTED
SUMMARY:tief
END:X-NESTED
END:VALARM
SUMMARY:Mit Wecker`));
    const durationFirst = cal(vevent(`
UID:dur-1
DURATION:P2D
DTSTART:20261024T200000
SUMMARY:Über die Zeitumstellung`), vevent(`
UID:dur-2
DTSTART;VALUE=DATE:20261024
DURATION:P3D
DTEND;VALUE=DATE:20261026
SUMMARY:DTEND gewinnt`), vevent(`
UID:dur-3
DTSTART:20261024T200000
DURATION:-PT1H
SUMMARY:negative Dauer`));
    const series = cal(vevent(`
UID:series-1
DTSTART:20260907T180000
DTEND:20260907T193000
RRULE:FREQ=WEEKLY;BYDAY=MO
EXDATE:20260914T180000,20260921T180000
EXDATE;VALUE=DATE:20260928
EXDATE:kaputt,20261005T180000
SUMMARY:Training`), vevent(`
UID:series-1
RECURRENCE-ID:20261012T180000
DTSTART:20261013T190000
DTEND:20261013T203000
SUMMARY:Training (verschoben)`), vevent(`
UID:series-1
RECURRENCE-ID;VALUE=DATE:20261019
STATUS:cancelled
DTSTART:20261019T180000
SUMMARY:fällt aus`), vevent(`
UID:gone-1
STATUS:CANCELLED
DTSTART:20260910T100000
RRULE:FREQ=DAILY
SUMMARY:abgesagte Serie`), vevent(`
UID:gone-1
RECURRENCE-ID:20260911T100000
DTSTART:20260911T110000
SUMMARY:Einzeltermin der abgesagten Serie`));
    const quoted = cal(vevent(`
UID:q-1
DTSTART;TZID="America/New_York: weird;zone":20260815T090000
DTEND;VALUE=date;VALUE=DATE-TIME:20260815T100000
X-PARAM;A="x:y";B=c:wert:mit:doppelpunkten
SUMMARY;LANGUAGE=de:Mit Parametern
LOCATION:https://example.org/a:b
ohne doppelpunkt
;nur:parameter
:ohne name
BEGIN:VEVENT
SUMMARY:verschachtelt im Termin
END:VEVENT
DESCRIPTION:nach dem inneren Block`));
    const crOnly = 'BEGIN:VCALENDAR\rBEGIN:VEVENT\rUID:cr-1\rDTSTART:20260101\rSUMMARY:nur CR\r  gefaltet\rEND:VEVENT\rEND:VCALENDAR';
    const lf = 'BEGIN:VEVENT\nUID:lf-1\nDTSTART:20260101T080000Z\nSUMMARY:\uD800einsam\nEND:VEVENT\nBEGIN:VEVENT\nUID:lf-2\nSUMMARY:offen ohne Ende';
    const long = cal(vevent(`
UID:${'u'.repeat(1001)}
DTSTART:20260101T080000
SUMMARY:${'s'.repeat(1005)}
LOCATION:${'ö'.repeat(1002)}
DESCRIPTION:${'d'.repeat(20003)}
RRULE:${'FREQ=DAILY;'.repeat(100)}`), vevent(`
UID:u-2
DTSTART:20260101T080000
RRULE:FREQ=DAILY;${'X'.repeat(984)}
SUMMARY:`));
    const files: Array<[string, string]> = [
      ['google', google], ['folded', folded], ['alarm', alarm], ['duration', durationFirst], ['series', series],
      ['quoted', quoted], ['cr only', crOnly], ['lf, unclosed, lone surrogate', lf], ['long fields', long],
      ['no calendar', 'Hallo Welt\r\nDas ist kein Kalender'], ['empty', ''], ['only VCALENDAR', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'],
      ['lowercase', 'begin:vcalendar\r\nbegin:vevent\r\nuid:low\r\ndtstart:20260505t101010z\r\nsummary:klein\r\nend:vevent\r\nend:vcalendar'],
      ['end without begin', 'END:VEVENT\r\nBEGIN:VCALENDAR\r\nEND:VALARM\r\nBEGIN:VEVENT\r\nDTSTART:20260601\r\nEND:VEVENT'],
    ];
    for (const [, text] of files) q('file', { text, zone: zoneFor(text) }, () => P.parseIcsFile(text));
    q('file', { text: 7, zone: [] }, () => P.parseIcsFile(7 as never));

    // ── the import ──────────────────────────────────────────────────────────
    const spans = cal(vevent(`
UID:allday-1
DTSTART;VALUE=DATE:20260803
DTEND;VALUE=DATE:20260806
SUMMARY:Urlaub`), vevent(`
UID:allday-2
DTSTART;VALUE=DATE:20260803
DTEND;VALUE=DATE:20260804
SUMMARY:Ein Tag`), vevent(`
UID:allday-3
DTSTART;VALUE=DATE:20260803
SUMMARY:Ohne Ende`), vevent(`
UID:night-1
DTSTART:20261024T220000
DTEND:20261025T060000
SUMMARY:Nacht über die Zeitumstellung`), vevent(`
UID:span-1
DTSTART:20260803T090000
DTEND:20260805T170000
SUMMARY:Schulung`), vevent(`
UID:span-2
DTSTART:20260803T090000
DTEND:20260805T090000
SUMMARY:Genau zwei Tage`), vevent(`
UID:dur-45
DTSTART:20260803T090000
DTEND:20260803T094500
SUMMARY:  Fünfundvierzig  `), vevent(`
UID:dur-120
DTSTART:20260803T090000
DTEND:20260803T110000
LOCATION:   `), vevent(`
UID:back
DTSTART:20260803T090000
DTEND:20260803T080000
DESCRIPTION:  Notiz mit Rand  `), vevent(`
UID:utc
DTSTART:20260803T070000Z
DTEND:20260803T073000Z
SUMMARY:UTC`), vevent(`
UID:  dup
DTSTART:20260701T100000
SUMMARY:erste Fassung`), vevent(`
UID:dup
DTSTART:20260702T100000
DTEND:20260702T101500
SUMMARY:zweite Fassung`), vevent(`
DTSTART:20260704T100000
SUMMARY:ohne UID eins`), vevent(`
SUMMARY:ohne Beginn`), vevent(`
UID:
DTSTART:20260705T100000
SUMMARY:leere UID`), vevent(`
RECURRENCE-ID:20260706T100000
DTSTART:20260706T110000
RRULE:FREQ=DAILY
EXDATE:20260707T110000
SUMMARY:Einzeltermin ohne UID`), vevent(`
RECURRENCE-ID:20260707T100000
STATUS:CANCELLED
DTSTART:20260707T110000`), vevent(`
UID:orphan
RECURRENCE-ID:20260708T100000
DTSTART:20260708T120000
SUMMARY:Einzeltermin ohne Serie`), vevent(`
UID:single-ov
DTSTART:20260709T100000
SUMMARY:keine Serie`), vevent(`
UID:single-ov
RECURRENCE-ID:20260709T100000
DTSTART:20260709T150000
SUMMARY:geändert`), vevent(`
UID:twice-ov
DTSTART:20260710T100000
RRULE:FREQ=DAILY;COUNT=3
EXDATE:20260712T100000
SUMMARY:Serie`), vevent(`
UID:twice-ov
RECURRENCE-ID:20260711T100000
DTSTART:20260711T120000
SUMMARY:erste Änderung`), vevent(`
UID:twice-ov
RECURRENCE-ID:20260711T100000
DTSTART:20260711T130000
SUMMARY:zweite Änderung`));
    for (const [text, untitled] of [[google, 'Ohne Titel'], [series, undefined], [spans, '(kein Titel)'], [durationFirst, 'x'], [folded, undefined], [lf, 'u'], [crOnly, 'u'], [long, 'u']] as Array<[string, string | undefined]>) {
      q('import', { text, zone: zoneFor(text), untitled }, () => I.parseIcsDetailed(text, { untitled }));
    }
    q('import', { text: 'kein Kalender', zone: [], untitled: 'u' }, () => I.parseIcsDetailed('kein Kalender', { untitled: 'u' }));

    const existing = { id: 'ics:abc', title: 'Alt', date: '2026-08-01', startTime: '09:00', duration: 'custom', customDurationMinutes: 45, endDate: '2026-08-02', spanMode: 'continuous', rrule: 'FREQ=DAILY', exdates: ['2026-08-03'], address: 'alt', note: undefined, color: 'red', reminders: [{ preset: '10min' }], invitees: ['x'], shielded: true };
    const imported = { id: 'ics:abc', title: 'Neu', date: '2026-08-05', startTime: '10:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue', address: undefined, note: 'neu' };
    q('merge', { existing, imported }, () => I.mergeReimportedEvent(existing as never, imported as never));
    q('merge', { existing: { id: 'x' }, imported: { ...imported, endDate: '2026-08-06', exdates: [] } }, () => I.mergeReimportedEvent({ id: 'x' } as never, { ...imported, endDate: '2026-08-06', exdates: [] } as never));
    q('merge', { existing: null, imported }, () => I.mergeReimportedEvent(null as never, imported as never));
    q('merge', { existing, imported: null }, () => I.mergeReimportedEvent(existing as never, null as never));

    // ── the export ──────────────────────────────────────────────────────────
    const E = (id: string, over: Rec) => ({ id, title: `Termin ${id}`, date: '2026-10-22', startTime: '10:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue', ...over });
    const own = [
      E('e1', { address: 'Markt 1', note: 'Notiz' }),
      E('e2', { duration: 'allday', date: '2026-10-24' }),
      E('e3', { date: '2026-10-05', startTime: '18:00', duration: '30min', rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2026-10-12', '2026-10-19'] }),
      E('e4', { date: '2026-10-06', rrule: 'FREQ=WEEKLY;COUNT=4', shielded: true, address: 'geheim', note: 'geheim' }),
      E('e5', { date: '2026-10-26', endDate: '2026-10-28', startTime: '09:00', duration: 'custom', customDurationMinutes: 480 }),
      E('e6', { date: '2026-10-26', endDate: '2026-10-28', startTime: '09:00', duration: 'custom', customDurationMinutes: 480, spanMode: 'continuous' }),
      E('e7', { date: '2026-10-23', endDate: '2026-10-25', startTime: '22:00', duration: 'custom', customDurationMinutes: 600 }),
      E('e8', { date: '2026-11-02', endDate: '2026-11-04', startTime: '09:00', duration: '2h', rrule: 'FREQ=WEEKLY;COUNT=3', exdates: ['2026-11-10'] }),
      E('e9', { date: '2026-11-02', endDate: '2026-11-05', startTime: '09:00', duration: '1h', skipDays: [1], exdates: ['2026-11-04'] }),
      E('ics:google-1@x', { date: '2026-10-30', startTime: '23:30', duration: '1h' }),
      E('e10', { date: '2026-12-01', duration: 'allday', endDate: '2026-12-03', spanMode: 'continuous', rrule: 'FREQ=YEARLY', exdates: ['2027-12-01'] }),
      E('e11', { date: '2026-09-01', endDate: '2026-10-02' }),
      E('e12', { date: '2026-08-01' }),
      E('e13', { date: '2027-02-01' }),
      E('e14', { title: 'Zeile\r\nzwei; drei, vier\\ fünf\u0007\u0000 \r einsam', note: 'ä'.repeat(60) + '😀'.repeat(30), rrule: 'FREQ=DAILY;COUNT=2\r\nATTENDEE:mailto:x@y', exdates: ['2026-10-23'] }),
      E('e15', { rrule: 'RRULE:freq=daily;count=2', exdates: [], startTime: undefined, duration: 'allday' }),
      E('e16', { duration: 'custom', customDurationMinutes: 1500 }),
      E('e17', { duration: 'weird' }),
      E('e18', { title: '', address: '', note: '' }),
    ];
    const spaceEvents = [
      { spaceId: 's1', spaceName: 'Verein', postId: 'p1', title: 'Fest', date: '2026-10-25', time: '00:00', location: 'Halle' },
      { spaceId: 's1', spaceName: 'Verein', postId: 'p2', title: 'Spät', date: '2026-10-25', time: '23:30' },
      { spaceId: 's2', spaceName: 'Schule', postId: 'p3', title: 'Elternabend', date: '2026-10-26', time: '19:00' },
      { spaceId: 's1', spaceName: 'Verein', postId: 'p4', title: 'Draußen', date: '2027-03-01', time: '' },
    ];
    const birthdays = [
      { id: 'b1', name: 'Oma', date: '12-24', year: 1940, note: 'Blumen' },
      { id: 'b2', name: 'Leo', date: '02-29', year: 2003 },
      { id: 'b3', name: 'Mia', date: '02-29' },
      { id: 'b4', name: 'Ohne', date: '05-05' },
      { id: 'b5', name: 'Kaputt', date: '5-5' },
      { id: 'b6', name: 'Text', date: '03-01', year: '1990' },
    ];
    const blocks = [
      { id: 'k1', name: 'Arbeit', startTime: '08:00', endTime: '16:00', daysOfWeek: [0, 1, 2, 3, 4], exceptions: [
        { id: 'x1', startDate: '2026-10-26', endDate: '2026-10-27', substituteBlockId: 'k3' },
        { id: 'x2', startDate: '2026-09-01', endDate: '2026-10-23' },
        { id: 'x3', startDate: '2026-11-02', endDate: '9999-12-31' },
        { id: 'x4', startDate: 'bald', endDate: '2026-11-01' },
      ] },
      { id: 'k2', name: 'Nacht', startTime: '22:00', endTime: '06:00', daysOfWeek: [5, 6] },
      { id: 'k3', name: 'Homeoffice', startTime: '09:00', endTime: '17:00', daysOfWeek: [] },
      { id: 'k4', name: 'Leer', startTime: '10:00', endTime: '10:00', daysOfWeek: [2] },
      { id: 'k5', name: 'Sonntag', startTime: '10:00', endTime: '11:00', daysOfWeek: [6, 9, '1'] },
    ];
    const exportCase = (over: Rec) => {
      const input = {
        ownEvents: own, spaceEvents, birthdays, blocks,
        contentTypes: new Set(['events', 'birthdays', 'blocks']), selectedLayerIds: new Set([X.PERSONAL_LAYER_ID, X.spaceLayerId('s1')]),
        rangeStart: '2026-10-01', rangeEnd: '2026-12-31', ...over,
      } as Rec;
      const args = {
        ...input, contentTypes: [...(input.contentTypes as Set<string>)], selectedLayerIds: [...(input.selectedLayerIds as Set<string>)],
        now: FIXED_NOW,
      };
      q('export', args, () => X.generateIcs(input as never));
    };
    exportCase({});
    exportCase({ contentTypes: new Set(['events']), selectedLayerIds: new Set([X.spaceLayerId('s2')]) });
    exportCase({ contentTypes: new Set(['birthdays', 'blocks']), rangeStart: '2026-10-26', rangeEnd: '2026-10-26' });
    exportCase({ rangeStart: '2027-01-01', rangeEnd: '2028-12-31', ownEvents: own.slice(0, 13) });
    exportCase({ contentTypes: new Set([]), selectedLayerIds: new Set([]) });
    exportCase({ ownEvents: [E(7 as never, {})] });
    exportCase({ ownEvents: [E('e', { title: 5 })] });
    exportCase({ ownEvents: [E('e', { rrule: 'FREQ=DAILY', exdates: '2026-10-23' })] });
    exportCase({ ownEvents: [], spaceEvents: [], birthdays: [], blocks: [{ id: 'z', name: 'z', startTime: '08:00', endTime: '09:00', daysOfWeek: [1], exceptions: { length: 1 } }] });
    // Substitute days (4460ck: the core asks part 8 itself): overlapping
    // pauses (the first one holds the day), a substitute that is the block
    // itself, one that is gone, one without a name, one over midnight, and a
    // window whose ends are no plain days.
    const subBlocks = [
      { id: 's1', name: 'Schule', startTime: '08:00', endTime: '13:00', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], exceptions: [
        { id: 'p1', startDate: '2026-10-26', endDate: '2026-10-28', substituteBlockId: 's2' },
        { id: 'p2', startDate: '2026-10-27', endDate: '2026-10-30', substituteBlockId: 's3' },
        { id: 'p3', startDate: '2026-11-02', endDate: '2026-11-02', substituteBlockId: 's1' },
        { id: 'p4', startDate: '2026-11-03', endDate: '2026-11-03', substituteBlockId: 'weg' },
        { id: 'p5', startDate: '2026-11-04', endDate: '2026-11-05', substituteBlockId: 's4' },
        { id: 'p6', startDate: '2026-11-06', endDate: '2026-11-06' },
        { id: 'p7', startDate: '2026-11-06', endDate: '2026-11-07', substituteBlockId: 's2' },
      ] },
      { id: 's2', name: 'Ferien', startTime: '10:00', endTime: '11:00', daysOfWeek: [] },
      { id: 's3', name: 'Praktikum', startTime: '07:00', endTime: '16:00', daysOfWeek: [] },
      { id: 's4', startTime: '07:00', endTime: '16:00', daysOfWeek: [] },
      { id: 's5', name: 'Nachtschicht', startTime: '22:00', endTime: '06:00', daysOfWeek: [2, 3], exceptions: [
        { id: 'n1', startDate: '2026-10-28', endDate: '2026-10-29', substituteBlockId: 's3' },
      ] },
    ];
    const subsOnly = { contentTypes: new Set(['blocks']), ownEvents: [], spaceEvents: [], birthdays: [], blocks: subBlocks };
    exportCase({ ...subsOnly, rangeStart: '2026-10-25', rangeEnd: '2026-11-10' });
    exportCase({ ...subsOnly, rangeStart: '2026-10-28', rangeEnd: '2026-10-28' });
    exportCase({ ...subsOnly, rangeStart: '2026-10', rangeEnd: '2026-11-10' });
    exportCase({ ...subsOnly, rangeStart: '2026-10-25', rangeEnd: '' });
    exportCase({ ...subsOnly, rangeStart: '2026-11-08', rangeEnd: '2026-11-01' });

    // ── the export window ───────────────────────────────────────────────────
    for (const preset of ['thisYear', 'last12', 'next12', 'custom']) {
      for (const today of [new Date(2026, 9, 21, 14, 0), new Date(2028, 1, 29, 9, 0), new Date(2026, 0, 1, 0, 30)]) {
        q('preset', { preset, y: today.getFullYear(), m: today.getMonth(), d: today.getDate() }, () => X.presetRange(preset as never, today));
      }
    }

    return {
      note: 'Card 5 .ics (4022): each case is the adapter call (question q, argument text a with day-core.ts marks, zone = the device offsets [utcMs, minutes east]) and the web answer ret ({"throws":"TypeError"} / {"throws":"Error"} = no calendar). A fresh import id is "ics:" + fresh. Local time is Europe/Berlin.',
      sources: ['src/app/lib/ics-parse.ts', 'src/app/lib/ics-import.ts', 'src/app/lib/ics-export.ts', 'src/app/lib/local-zone.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      fresh: FRESH,
      cases,
    };
  } finally {
    (crypto as { randomUUID: () => string }).randomUUID = realUuid as () => string;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.cases.length < 90) problems.push('day-ics: fewer cases than written');
  const google = doc.cases.find((c) => c.q === 'import' && c.a.includes('abc123@google.com'));
  if (!google?.ret.includes('"ics:abc123@google.com"')) problems.push('day-ics: the Google event lost its id');
  const exp = doc.cases.find((c) => c.q === 'export');
  if (!exp?.ret.includes('BEGIN:VCALENDAR') || exp.ret.includes('ATTENDEE:mailto')) problems.push('day-ics: the export lost its frame or let an RRULE inject a line');
  return problems;
}
