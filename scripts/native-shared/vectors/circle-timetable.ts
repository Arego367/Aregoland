/**
 * Circle timetable vectors (N2, card 11 11.31, 2950c/2950f/2950x): the
 * timetables of a Kreis group `aregoland_group_timetable`
 * (`group-timetable.ts`), written by the web app's own functions — every
 * writer step by step (own plans with the default grid or a given one, the
 * name, the settings, the grid replaced with its removal marks, lessons new
 * and changed with „für alle Stunden dieses Fachs", the picture, the days of
 * a picture plan, the copy from a house with its derived ids and removal
 * marks, a lesson and a plan removed), plans received from members (a new
 * plan from anyone, as removed only from its creator; removal only from the
 * creator's account, no group change by id), plans from my own devices, the
 * merge per field, per grid row, per lesson and per weekday (LWW over stamps
 * read as milliseconds), the sanitising of what arrives (garbled rows,
 * lessons, days, picture, house link, names cut at 200), the cap of 60 with
 * its removal marks first, the readers' sort order, refused / waits for the
 * creator, the local clean-up, move and drop of a group's plans with this
 * device's ticks and chosen weeks, this device's records (the packed ticks
 * bound to the day, the chosen week A/B), stored texts JavaScript reads in
 * its own way, records that make the code throw, a store that refuses (shelf
 * and nowhere), stamps in forms other than `toISOString`.
 *
 * The clock moves one minute per step unless a step sets `now`. Every step
 * records the arguments the caller handed over (`args`, JSON text, resolved
 * against the stored plans where a step names a stored plan, row or lesson)
 * and the device's day (`day`, `heutigerTag()` — local time, which the
 * adapter hands to the core). Records and every answer are recorded as JSON
 * TEXT — the file sorts object members, the store keeps the writer's order.
 * The account rule (`isSenderAccountProven`) runs on my identity and my
 * linked devices (`identity`).
 *
 * The device's zone is Europe/Berlin while this runs. The writer runs in a
 * process of its own (it drives the sync engine's module state). The
 * distributor's pot (`initTimetableSync`) is caught on its way into the
 * engine's registry: its `readState` is the list, its `applyRemove` the
 * local drop of a plan (`dropTimetablePlanLocal`), which is not exported.
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core. The committed file was the web app's behaviour
 * from before the switch; since 4003c (the CEO's reader bounds) it is
 * written through the adapters, the bounds changing behaviour on purpose —
 * the core must keep it
 * (`core/tests/vectors_circle_timetable.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const _R1 = 'me1:a1';
const _R2 = 'me1:b1';

const KEYS = [
  'aregoland_group_timetable',
  'aregoland_timetable_packed',
  'aregoland_timetable_week',
] as const;

type Plan = Record<string, unknown> & { id?: unknown; slots?: Record<string, unknown>[]; lessons?: Record<string, unknown>[] };
type Args = unknown[] | ((stored: Plan[]) => unknown[]);
type Step = Record<string, unknown> & { op: string; args?: Args };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const SETUP: Step[] = [{ op: 'identity', deviceId: 'me1', linked: ['me2'] }];
const ME = { deviceId: 'me1' };

const S = (k: number) => iso(T0 - (20 - k) * MIN);
const slot = (id: string, over: Record<string, unknown> = {}) => ({ id, label: '', from: '08:00', to: '08:45', updatedAt: S(0), ...over });
const lesson = (id: string, over: Record<string, unknown> = {}) => ({ id, weekday: 0, slotId: 's1', subject: 'Mathe', updatedAt: S(0), ...over });
const plan = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', name: `Plan ${id}`, nameUpdatedAt: S(0), source: 'own', alternating: false, settingsUpdatedAt: S(0),
  slots: [slot('s1'), slot('s2', { from: '08:45', to: '09:30' })], lessons: [lesson('l1')], createdBy: 'a1', createdAt: S(0), ...over,
});

/** The stored plan at `k` (its id), its row `r`, its lesson `l`. */
const pid = (st: Plan[], k: number) => st[k]?.id as string;
const sid = (st: Plan[], k: number, r: number) => st[k]?.slots?.[r]?.id as string;
const lid = (st: Plan[], k: number, l: number) => st[k]?.lessons?.[l]?.id as string;

const HOUSE = [
  { id: 'e1', subject: ' Deutsch ', weekday: 1, startTime: '08:00', endTime: '08:45', room: ' 12 ', teacherName: ' Frau A ' },
  { id: 'e2', subject: 'Mathe', weekday: 1, startTime: '08:45', endTime: '09:30', status: 'cancelled', statusNote: ' fällt aus ' },
  { id: 'e3', subject: 'Sport', weekday: 5, startTime: '08:00', endTime: '08:45', status: 'substitution', substituteTeacherName: ' Herr B ', substituteRoom: ' Halle ' },
  { id: 'e4', subject: 'Kunst', weekday: 3, startTime: '10-00', endTime: '10:45', status: 'normal' },
  { id: 'e5', subject: '   ', weekday: 2, startTime: '08:00', endTime: '08:45' },
  { id: 'e6', subject: 'Musik', weekday: 6, startTime: '08:00', endTime: '08:45' },
  { id: 7, subject: 'Zahl', weekday: 2, startTime: '08:00', endTime: '08:45' },
  { id: 'e8', subject: 'Bio', weekday: 2.5, startTime: '08:00', endTime: '08:45' },
  { id: 'e9', subject: 'Chemie', weekday: 2, startTime: 800, endTime: '08:45' },
  null,
  { id: 'e10', subject: 'Physik', weekday: 4, startTime: '07:10', endTime: '07:55', room: '  ' },
];

const SCENARIOS: Scenario[] = [
  {
    name: 'timetable-own',
    steps: [
      { op: 'tLoad', args: ['g1'] },
      { op: 'tCreate', args: ['g1', '  Mia  ', ME] },
      { op: 'tCreate', args: ['g1', '   ', ME, { alternating: true, slots: [slot('c1'), slot('c2', { from: '09:00', isBreak: true })] }] },
      { op: 'tCreate', args: ['g2', 'Ben', {}, { alternating: 1 }] },
      { op: 'tCreate', args: ['g1', 'Nul', ME, { slots: null }] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tCount', args: ['g1'] },
      { op: 'tCount', args: ['g2'] },
      { op: 'tList' },
      { op: 'tRename', args: (st) => [pid(st, 0), '  Mia B. '] },
      { op: 'tRename', args: (st) => [pid(st, 0), '   '] },
      { op: 'tRename', args: ['gibts-nicht', 'X'] },
      { op: 'tSettings', args: (st) => [pid(st, 0), { source: 'image' }] },
      { op: 'tSettings', args: (st) => [pid(st, 0), { alternating: true }] },
      { op: 'tSettings', args: (st) => [pid(st, 0), {}] },
      { op: 'tSettings', args: (st) => [pid(st, 0), { source: null, alternating: false }] },
      { op: 'tSettings', args: ['gibts-nicht', { source: 'own' }] },
      // The grid: row 0 as it is, row 1 renamed, a new row, the rest marked.
      { op: 'tSlots', args: (st) => [pid(st, 0), [st[0].slots![0], { ...st[0].slots![1], label: 'Erste' }, { id: 'neu1', label: '', from: '13:20', to: '14:05' }]] },
      // The same again: nothing restamped.
      { op: 'tSlots', args: (st) => [pid(st, 0), st[0].slots!.filter((s) => !s.removed).map((s) => ({ id: s.id, label: s.label, from: s.from, to: s.to, isBreak: s.isBreak }))] },
      // A removed row back, a break flag, a doubled id.
      { op: 'tSlots', args: (st) => [pid(st, 0), [{ ...st[0].slots![3], isBreak: false }, { ...st[0].slots![0], isBreak: 1 }, { id: 'neu1', label: 'B', from: '13:20', to: '14:05' }, { id: 'neu1', label: 'C', from: '13:20', to: '14:05', src: 'space', removed: true }]] },
      { op: 'tSlots', args: ['gibts-nicht', []] },
      // Lessons.
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 0, slotId: sid(st, 0, 0), subject: ' Mathe ', room: ' 101 ', bring: [' Lineal ', '', '  '] }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 0, slotId: sid(st, 0, 0), subject: 'Deutsch', teacher: ' Frau K ', room: '   ' }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { id: lid(st, 0, 0), weekday: 1, slotId: sid(st, 0, 1), subject: 'Deutsch 2', bring: [] }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { id: 'gibts-nicht', weekday: 1, slotId: sid(st, 0, 1), subject: 'X' }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 1, slotId: sid(st, 0, 1), subject: '   ' }] },
      { op: 'tLesson', args: ['gibts-nicht', { weekday: 1, slotId: 's', subject: 'X' }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 2, slotId: sid(st, 0, 0), subject: 'Schwimmen', bring: ['Schwimmzeug'] }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 4, slotId: sid(st, 0, 1), subject: 'Schwimmen' }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 3, slotId: sid(st, 0, 1), subject: 'Schwimmen', week: 'B' }] },
      // „Für alle Stunden dieses Fachs": room, teacher and the things to bring travel, the subject too.
      { op: 'tLesson', args: (st) => [pid(st, 0), { id: lid(st, 0, 1), weekday: 2, slotId: sid(st, 0, 0), subject: 'Schwimmen!', room: 'Bad', bring: ['Handtuch', ' Schwimmzeug '] }, { applyToSubject: true }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 0, slotId: sid(st, 0, 0), subject: 'Neu', teacher: 'T' }, { applyToSubject: 1 }] },
      // The alternating plan: weeks kept, a cell per week.
      { op: 'tLesson', args: (st) => [pid(st, 1), { weekday: 0, slotId: 'c1', subject: 'Bio', week: 'B' }] },
      { op: 'tLesson', args: (st) => [pid(st, 1), { weekday: 0, slotId: 'c1', subject: 'Chemie', week: 'A' }] },
      { op: 'tLesson', args: (st) => [pid(st, 1), { weekday: 0, slotId: 'c1', subject: 'Beide' }] },
      { op: 'tLesson', args: (st) => [pid(st, 1), { weekday: 0, slotId: 'c1', subject: 'Bio neu', week: 'B' }] },
      // The picture.
      { op: 'tImage', args: (st) => [pid(st, 0), { attachmentId: 'att1', mime: 'image/png', name: '  ' }] },
      { op: 'tImage', args: (st) => [pid(st, 0), { attachmentId: 'att2', mime: 'image/jpeg', name: ' Plan 4b ' }] },
      { op: 'tImage', args: (st) => [pid(st, 0), null] },
      { op: 'tImage', args: ['gibts-nicht', null] },
      // The days of a picture plan.
      { op: 'tDay', args: (st) => [pid(st, 0), 2, { endTime: ' 13:15 ', bring: ['Turnbeutel', ' '] }] },
      { op: 'tDay', args: (st) => [pid(st, 0), 0, { endTime: '   ' }] },
      { op: 'tDay', args: (st) => [pid(st, 0), 2, {}] },
      { op: 'tDay', args: (st) => [pid(st, 0), 5, {}] },
      { op: 'tDay', args: (st) => [pid(st, 0), -1, {}] },
      { op: 'tDay', args: (st) => [pid(st, 0), 1.5, {}] },
      { op: 'tDay', args: (st) => [pid(st, 0), '2', {}] },
      { op: 'tDay', args: ['gibts-nicht', 1, {}] },
      // From a house: derived ids, a grid from the times, the details only when asked.
      { op: 'tSpace', args: (st) => [pid(st, 0), { spaceId: 'h1', spaceName: ' Schule ', withDetails: false }, HOUSE] },
      { op: 'tSpace', args: (st) => [pid(st, 0), { spaceId: 'h1', spaceName: 'Schule', withDetails: false }, HOUSE] },
      { op: 'tSpace', args: (st) => [pid(st, 0), { spaceId: 'h1', spaceName: '  ', withDetails: 1 }, HOUSE.slice(0, 3)] },
      { op: 'tSpace', args: (st) => [pid(st, 0), { spaceId: 'h1', spaceName: 'S', withDetails: true }, [HOUSE[1], HOUSE[0]]] },
      { op: 'tSpace', args: (st) => [pid(st, 2), { spaceId: 5, spaceName: 'Zahl', withDetails: true }, []] },
      { op: 'tSpace', args: ['gibts-nicht', { spaceId: 'h1', spaceName: 'S', withDetails: true }, HOUSE] },
      // A lesson removed: only own ones.
      { op: 'tRemoveLesson', args: (st) => [pid(st, 0), lid(st, 0, 0)] },
      { op: 'tRemoveLesson', args: (st) => [pid(st, 0), lid(st, 0, 0)] },
      { op: 'tRemoveLesson', args: (st) => [pid(st, 0), 'ttx-h1-e1'] },
      { op: 'tRemoveLesson', args: ['gibts-nicht', 'x'] },
      { op: 'tRemove', args: (st) => [pid(st, 3)] },
      { op: 'tRemove', args: (st) => [pid(st, 3)] },
      { op: 'tRemove', args: ['gibts-nicht'] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tCount', args: ['g1'] },
      { op: 'tLoad', args: ['g3'] },
    ],
  },
  {
    name: 'timetable-received',
    steps: [
      ...SETUP,
      { op: 'tWaits', args: [plan('pa'), 'a1'] },
      { op: 'tWaits', args: [plan('pa', { deleted: true }), 'b1'] },
      { op: 'tWaits', args: [plan('pa', { deleted: true }), 'a1'] },
      { op: 'tWaits', args: [plan('pa', { deleted: 1 }), 'b1'] },
      // A new plan from a member it lets change it (5017: „all"); a new
      // REMOVED one only from its creator.
      { op: 'tReceive', args: [plan('pa', { deleted: true, deletedAt: S(1) }), 'b1'] },
      { op: 'tReceive', args: [plan('pa', { editMode: 'all', editUpdatedAt: S(0) }), 'b1'] },
      { op: 'tReceive', args: [plan('pb', { deleted: true, deletedAt: S(1) }), 'a1'] },
      { op: 'tWaits', args: [plan('pa', { deleted: true }), 'b1'] },
      { op: 'tRefused', args: [plan('pa'), 'b1'] },
      { op: 'tRefused', args: [plan('pa', { groupId: 'g2' }), 'a1'] },
      { op: 'tRefused', args: [plan('zz', { groupId: 'g2' }), 'a1'] },
      // Per field, per row, per lesson, per day.
      {
        op: 'tReceive',
        args: [plan('pa', {
          name: 'Neu', nameUpdatedAt: S(2), source: 'image', alternating: true, settingsUpdatedAt: S(2),
          slots: [slot('s1', { label: 'Älter', updatedAt: iso(T0 - 30 * MIN) }), slot('s3', { from: '10:00', updatedAt: S(2) })],
          lessons: [lesson('l1', { subject: 'Neuer', updatedAt: S(2) }), lesson('l2', { weekday: 1, week: 'B', bring: ['a', 5, 'b'], updatedAt: S(2) })],
          days: [{ weekday: 1, endTime: '12:00', bring: ['x'], updatedAt: S(2) }],
          image: { attachmentId: 'att', mime: 'image/png', name: 'Bild' }, imageUpdatedAt: S(2),
          spaceLink: { spaceId: 'h1', spaceName: 'Haus', withDetails: true, updatedAt: S(2) },
        }), 'b1'],
      },
      // Older pieces lose, a picture taken away wins by its own stamp.
      { op: 'tReceive', args: [plan('pa', { name: 'Alt', nameUpdatedAt: S(1), lessons: [lesson('l1', { subject: 'Alt', updatedAt: S(1) })], imageUpdatedAt: S(3), days: [{ weekday: 1, endTime: '09:00', updatedAt: S(1) }, { weekday: 2, updatedAt: S(1) }] }), 'b1'] },
      // Removal only from the creator's account.
      { op: 'tReceive', args: [plan('pa', { deleted: true, deletedAt: S(4) }), 'b1'] },
      { op: 'tReceive', args: [plan('pa', { deleted: true, deletedAt: S(4), createdBy: 'b1' }), 'b1'] },
      { op: 'tLoad', args: ['g1'] },
      // No group change by id; the same plan arriving for another group.
      { op: 'tReceive', args: [plan('pa', { groupId: 'g2', name: 'Fremd', nameUpdatedAt: S(5) }), 'a1'] },
      { op: 'tReceive', args: [plan('pa', { deleted: true, deletedAt: S(5) }), 'a1'] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tReceive', args: [plan('pa', { deleted: false, deletedAt: S(6), name: 'Wieder', nameUpdatedAt: S(6) }), 'a1'] },
      // My own linked device stands for me (account proven).
      { op: 'tReceive', args: [plan('pc', { createdBy: 'me2' }), 'me2'] },
      { op: 'tReceive', args: [plan('pc', { createdBy: 'me2', deleted: true, deletedAt: S(3) }), 'me1'] },
      // Garbled plans.
      { op: 'tReceive', args: [null, 'a1'] },
      { op: 'tReceive', args: ['text', 'a1'] },
      { op: 'tReceive', args: [{ id: 5, groupId: 'g1' }, 'a1'] },
      { op: 'tReceive', args: [{ id: 'pd' }, 'a1'] },
      { op: 'tReceive', args: [plan('pe'), ''] },
      { op: 'tReceive', args: [{ id: '', groupId: '' }, 'a1'] },
      // Over-long input: the name is cut at 200 units, an id is kept as it is.
      { op: 'tReceive', args: [plan('x'.repeat(300), { groupId: 'G'.repeat(300), name: `${'N'.repeat(199)}\u{1F600}tail`, createdBy: 'C'.repeat(300), slots: [slot('S'.repeat(300), { label: 'L'.repeat(300) })], lessons: [lesson('I'.repeat(300), { subject: 'U'.repeat(300), bring: Array.from({ length: 30 }, (_, i) => `b${i}`) })] }), 'a1'] },
      { op: 'tReceive', args: [plan('pf', { name: 7, createdBy: 7, createdAt: 'kaputt', source: 'house', alternating: 'yes', nameUpdatedAt: iso(T0 + 6 * MIN), settingsUpdatedAt: 'z' }), 'a1'] },
      // Garbled rows, lessons, days, picture, house link.
      {
        op: 'tReceive',
        args: [plan('pg', {
          slots: [null, 'x', 5, { id: 1, label: '', from: '', to: '', updatedAt: S(0) }, slot('ok', { isBreak: 'yes', src: 'own', removed: 1, extra: 1 }), slot('ok2', { isBreak: true, src: 'space', removed: true }), slot('st', { updatedAt: 'z' }), slot('fut', { updatedAt: iso(T0 + 30 * MIN) }), { id: 'nolabel', from: '', to: '', updatedAt: S(0) }],
          lessons: [null, lesson('w5', { weekday: 5 }), lesson('wf', { weekday: 1.5 }), lesson('ws', { weekday: '1' }), lesson('ok', { week: 'C', room: 5, teacher: 'T', src: 'x', status: 'normal', substituteTeacher: 'ST', substituteRoom: 7, statusNote: 'N', removed: 'yes', bring: 'x' }), lesson('ok2', { week: 'A', src: 'space', status: 'substitution', removed: true, bring: [] }), lesson('nos', { subject: 5 }), { id: 'noslot', weekday: 0, subject: 'X', updatedAt: S(0) }],
          days: [null, { weekday: 0, updatedAt: S(0), endTime: 5, bring: [1, 'a'] }, { weekday: 0, updatedAt: S(1), endTime: 'zweiter' }, { weekday: 5, updatedAt: S(0) }, { weekday: 1, updatedAt: 'z' }, { weekday: 2, updatedAt: S(0), bring: 'x' }],
          image: { attachmentId: 'a', mime: 5, name: '   ' }, imageUpdatedAt: 'z',
          spaceLink: { spaceId: 'h', spaceName: 5, withDetails: 'yes', updatedAt: S(0) },
        }), 'a1'],
      },
      { op: 'tReceive', args: [plan('ph', { slots: 'x', lessons: { a: 1 }, days: 'x', image: { attachmentId: '' }, spaceLink: { spaceId: 'h' } }), 'a1'] },
      { op: 'tReceive', args: [plan('pi', { image: 'x', spaceLink: { spaceId: '', updatedAt: S(0) }, days: null, deleted: true, deletedAt: 'z' }), 'a1'] },
      // Stamps far ahead freeze nothing: the piece is not taken.
      { op: 'tReceive', args: [plan('pa', { name: 'Zukunft', nameUpdatedAt: iso(T0 + 60 * MIN + 5 * MIN + 1), lessons: [lesson('l1', { subject: 'Zukunft', updatedAt: iso(T0 + 999 * DAY) })] }), 'a1'] },
      { op: 'tReceive', args: [plan('pa', { name: 'Grenze', nameUpdatedAt: iso(T0 + 36 * MIN + 5 * MIN), lessons: [lesson('l1', { subject: 'Grenze', updatedAt: iso(T0 + 36 * MIN) })] }), 'a1'] },
      // Stamps in other forms Date.parse reads.
      { op: 'tReceive', args: [plan('pj', { nameUpdatedAt: '2026-10-21T11:00:00Z', createdAt: '2026-10-21', settingsUpdatedAt: 'Wed, 21 Oct 2026 11:30:00 GMT', lessons: [lesson('l1', { updatedAt: '2026-10-21T11:30:00Z' })] }), 'a1'] },
      { op: 'tReceive', args: [plan('pj', { name: 'neu', nameUpdatedAt: '2026-10-21T11:00:01Z', lessons: [lesson('l1', { subject: 'neu', updatedAt: '2026-10-21T11:30:00.001Z' })] }), 'a1'] },
      { op: 'tReceive', args: [plan('pj', { name: 'gleich', nameUpdatedAt: '2026-10-21T11:00:01.000Z' }), 'a1'] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tCount', args: ['g1'] },
      // From my own device: no creator rule, the group stays mine.
      { op: 'tSynced', args: [plan('pa', { groupId: 'g2', name: 'Vom Handy', nameUpdatedAt: S(40), deleted: true, deletedAt: S(40), createdBy: 'zz' })] },
      { op: 'tSynced', args: [plan('pk', { createdBy: 'zz', deleted: true, deletedAt: S(1) })] },
      { op: 'tSynced', args: [null] },
      { op: 'tRefused', args: [null, 'a1'] },
      { op: 'tRefused', args: [{ id: 'pa' }, 'a1'] },
      { op: 'tWaits', args: [null, 'a1'] },
      { op: 'tWaits', args: [{ id: 'neu', deleted: true, createdBy: 5 }, 'a1'] },
      { op: 'tWaits', args: [{ id: 'neu', deleted: true, createdBy: 'me2' }, 'me1'] },
      { op: 'tWaits', args: [{ id: 'neu', deleted: true, createdBy: '' }, ''] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tLoad', args: ['g2'] },
      { op: 'tList' },
    ],
  },
  {
    // 5017: who may change a plan — only its creator (also a plan without
    // the field), chosen members, or all; set only from the creator's
    // account; a change from anybody else not taken and refused, unless the
    // sender carries a newer grant than this device holds.
    name: 'timetable-edit-rights',
    steps: [
      ...SETUP,
      { op: 'tReceive', args: [plan('ra'), 'a1'] },
      { op: 'tReceive', args: [plan('ra', { name: 'Emma', nameUpdatedAt: S(2) }), 'b1'] },
      { op: 'tRefused', args: [plan('ra', { name: 'Emma', nameUpdatedAt: S(2) }), 'b1'] },
      { op: 'tRefused', args: [plan('ra', { name: 'Anna', nameUpdatedAt: S(2) }), 'a1'] },
      // b1 names itself: not taken, but it waits for the creator's grant.
      { op: 'tReceive', args: [plan('ra', { editMode: 'chosen', editors: ['b1'], editUpdatedAt: S(3) }), 'b1'] },
      { op: 'tRefused', args: [plan('ra', { editMode: 'chosen', editors: ['b1'], editUpdatedAt: S(3) }), 'b1'] },
      { op: 'tRefused', args: [plan('ra', { editMode: 'chosen', editors: ['c1'], editUpdatedAt: S(3) }), 'b1'] },
      // The creator chooses b1 (garbled names dropped, each once).
      { op: 'tReceive', args: [plan('ra', { editMode: 'chosen', editors: ['b1', 5, '', 'b1', 'x'.repeat(129)], editUpdatedAt: S(3) }), 'a1'] },
      { op: 'tReceive', args: [plan('ra', { name: 'Emma', nameUpdatedAt: S(4) }), 'b1'] },
      // b1 changes the plan, never who may change it.
      { op: 'tReceive', args: [plan('ra', { name: 'Emma 2', nameUpdatedAt: S(5), editMode: 'all', editUpdatedAt: S(5) }), 'b1'] },
      { op: 'tReceive', args: [plan('ra', { name: 'Carl', nameUpdatedAt: S(6) }), 'c1'] },
      { op: 'tRefused', args: [plan('ra', { name: 'Carl', nameUpdatedAt: S(6) }), 'c1'] },
      // A garbled mode or a stamp far ahead is not taken.
      { op: 'tReceive', args: [plan('ra', { editMode: 'evil', editUpdatedAt: S(7) }), 'a1'] },
      { op: 'tReceive', args: [plan('ra', { editMode: 'all', editUpdatedAt: iso(T0 + 999 * DAY) }), 'a1'] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tReceive', args: [plan('ra', { editMode: 'all', editUpdatedAt: S(8) }), 'a1'] },
      { op: 'tReceive', args: [plan('ra', { name: 'Carl', nameUpdatedAt: S(9) }), 'c1'] },
      { op: 'tRefused', args: [plan('ra', { name: 'Carl', nameUpdatedAt: S(9) }), 'c1'] },
      // An older grant loses.
      { op: 'tReceive', args: [plan('ra', { editMode: 'creator', editUpdatedAt: S(1) }), 'a1'] },
      { op: 'tLoad', args: ['g1'] },
      // A new plan from a member it does not let change it; with „all" taken.
      { op: 'tReceive', args: [plan('rb'), 'b1'] },
      { op: 'tRefused', args: [plan('rb'), 'b1'] },
      { op: 'tRefused', args: [plan('rb', { deleted: true, deletedAt: S(1) }), 'b1'] },
      { op: 'tReceive', args: [plan('rc', { editMode: 'chosen', editors: ['b1'], editUpdatedAt: S(0) }), 'b1'] },
      // My own linked device stands for me.
      { op: 'tReceive', args: [plan('rd', { createdBy: 'a1', editMode: 'chosen', editors: ['me2'], editUpdatedAt: S(0) }), 'a1'] },
      { op: 'tReceive', args: [plan('rd', { name: 'Ich', nameUpdatedAt: S(2) }), 'me1'] },
      // The own writer.
      { op: 'tEditors', args: ['ra', 'chosen', ['b1', 'b1', '', 7]] },
      { op: 'tEditors', args: ['ra', 'bogus', ['b1']] },
      { op: 'tEditors', args: ['ra', 'creator', ['b1']] },
      { op: 'tEditors', args: ['gibts-nicht', 'all', []] },
      { op: 'tLoad', args: ['g1'] },
    ],
  },
  {
    // 4003c: the reader's bounds (ids 128, texts 200, note 500, times 16,
    // mime 100 and an image type, rows 40, lessons 400, bring 30 × 100), no
    // receiver clock for a new plan, no group change from my own device, and
    // the own writers' cuts and caps.
    name: 'timetable-bounds',
    steps: [
      ...SETUP,
      // Refused whole: an over-long id, group, creator; too many rows or lessons.
      { op: 'tReceive', args: [plan('i'.repeat(128), { groupId: 'g'.repeat(128), createdBy: 'c'.repeat(128) }), 'a1'] },
      { op: 'tReceive', args: [plan('i'.repeat(129)), 'a1'] },
      { op: 'tRefused', args: [plan('i'.repeat(129)), 'a1'] },
      { op: 'tReceive', args: [plan('pg', { groupId: 'g'.repeat(129) }), 'a1'] },
      { op: 'tRefused', args: [plan('pg', { groupId: 'g'.repeat(129) }), 'a1'] },
      { op: 'tReceive', args: [plan('pc', { createdBy: 'c'.repeat(129) }), 'a1'] },
      { op: 'tSynced', args: [plan('pc', { createdBy: 'c'.repeat(129) })] },
      { op: 'tRefused', args: [plan('pc', { createdBy: 'c'.repeat(129) }), 'a1'] },
      { op: 'tReceive', args: [plan('ps', { slots: Array.from({ length: 41 }, (_, i) => slot(`s${i}`)) }), 'a1'] },
      { op: 'tRefused', args: [plan('ps', { slots: Array.from({ length: 41 }, (_, i) => slot(`s${i}`)) }), 'a1'] },
      { op: 'tReceive', args: [plan('ps', { slots: Array.from({ length: 40 }, (_, i) => slot(`s${i}`)) }), 'a1'] },
      { op: 'tReceive', args: [plan('pl', { lessons: Array.from({ length: 401 }, (_, i) => lesson(`l${i}`)) }), 'a1'] },
      { op: 'tRefused', args: [plan('pl', { lessons: Array.from({ length: 401 }, (_, i) => lesson(`l${i}`)) }), 'a1'] },
      { op: 'tReceive', args: [plan('pl', { lessons: Array.from({ length: 400 }, (_, i) => lesson(`l${i}`)) }), 'a1'] },
      { op: 'tRefused', args: [plan('ok'), 'a1'] },
      // Over-long pieces dropped, things to bring bounded, picture and house link bounded.
      {
        op: 'tReceive',
        args: [plan('pp', {
          slots: [slot('S'.repeat(128)), slot('S'.repeat(129)), slot('lab', { label: 'L'.repeat(201) }), slot('lab2', { label: 'L'.repeat(200) }), slot('t16', { from: '0'.repeat(16) }), slot('t17', { to: '0'.repeat(17) })],
          lessons: [
            lesson('I'.repeat(129)), lesson('sl', { slotId: 'S'.repeat(129) }), lesson('su', { subject: 'U'.repeat(201) }), lesson('su2', { subject: '\u{1F600}'.repeat(100) }),
            lesson('ro', { room: 'R'.repeat(201) }), lesson('te', { teacher: 'T'.repeat(201) }), lesson('st', { substituteTeacher: 'T'.repeat(201) }), lesson('sr', { substituteRoom: 'R'.repeat(201) }),
            lesson('no', { statusNote: 'N'.repeat(501) }), lesson('no2', { statusNote: 'N'.repeat(500), room: 5 }),
            lesson('br', { bring: [...Array.from({ length: 40 }, (_, i) => `b${i}`)] }), lesson('br2', { bring: ['x'.repeat(101), 'x'.repeat(100), 5, 'ok'] }),
          ],
          days: [{ weekday: 0, endTime: '0'.repeat(17), updatedAt: S(0) }, { weekday: 0, endTime: '13:00', bring: Array.from({ length: 31 }, (_, i) => `d${i}`), updatedAt: S(0) }, { weekday: 1, endTime: '0'.repeat(16), bring: ['y'.repeat(101)], updatedAt: S(0) }],
          image: { attachmentId: 'a', mime: 'text/html', name: `  ${'B'.repeat(250)}  ` }, imageUpdatedAt: S(0),
          spaceLink: { spaceId: 'h1', spaceName: 'H'.repeat(250), withDetails: true, updatedAt: S(0) },
        }), 'a1'],
      },
      { op: 'tReceive', args: [plan('pi1', { image: { attachmentId: 'A'.repeat(129), mime: 'image/png', name: 'x' }, imageUpdatedAt: S(0), spaceLink: { spaceId: 'H'.repeat(129), spaceName: 'x', updatedAt: S(0) } }), 'a1'] },
      { op: 'tReceive', args: [plan('pi2', { image: { attachmentId: 'a', mime: `image/${'p'.repeat(95)}`, name: ' Bild ' }, imageUpdatedAt: S(0) }), 'a1'] },
      { op: 'tReceive', args: [plan('pi3', { image: { attachmentId: 'a', mime: `image/${'p'.repeat(94)}`, name: 7 }, imageUpdatedAt: S(0) }), 'a1'] },
      { op: 'tReceive', args: [plan('pi4', { image: { attachmentId: 'a', mime: 'IMAGE/PNG', name: '' }, imageUpdatedAt: S(0) }), 'a1'] },
      // No receiver clock: createdAt, else the earliest of the name and settings stamps, else refused.
      { op: 'tReceive', args: [plan('ca1', { createdAt: 'kaputt', nameUpdatedAt: S(5), settingsUpdatedAt: S(3) }), 'a1'] },
      { op: 'tReceive', args: [plan('ca2', { createdAt: undefined, nameUpdatedAt: 'z', settingsUpdatedAt: S(4) }), 'a1'] },
      { op: 'tReceive', args: [plan('ca3', { createdAt: iso(T0 + 999 * MIN), nameUpdatedAt: 'z', settingsUpdatedAt: iso(T0 + 999 * MIN) }), 'a1'] },
      { op: 'tSynced', args: [plan('ca4', { createdAt: 5, nameUpdatedAt: undefined, settingsUpdatedAt: '' })] },
      { op: 'tReceive', args: [plan('pa', { createdAt: 'kaputt' }), 'a1'] },
      // A known plan keeps its createdAt whatever arrives.
      { op: 'tReceive', args: [plan('pa', { createdAt: 'z', name: 'Neu', nameUpdatedAt: S(6) }), 'a1'] },
      // My own device naming another group for a known plan: refused, nothing changes.
      { op: 'tSynced', args: [plan('pa', { groupId: 'g2', name: 'Fremd', nameUpdatedAt: S(7) })] },
      { op: 'tSynced', args: [plan('pa', { name: 'Eigen', nameUpdatedAt: S(7) })] },
      { op: 'tLoad', args: ['g1'] },
      // Stored rows / lessons / days that are no arrays read as empty in the merge.
      { op: 'raw', key: 'aregoland_group_timetable', value: '[{"id":"s","groupId":"g1","slots":"abc","lessons":5,"days":"de","createdAt":"2026-01-01T00:00:00.000Z"}]' },
      { op: 'tReceive', args: [plan('s', { days: [{ weekday: 2, updatedAt: S(0) }] }), 'a1'] },
      { op: 'tSynced', args: [plan('s', { slots: [], lessons: [] })] },
      // The own writers: texts cut, lists capped (null).
      { op: 'raw', key: 'aregoland_group_timetable', value: '[]' },
      { op: 'tCreate', args: ['g1', `  ${'N'.repeat(250)}  `, ME, { slots: [slot('c1', { label: 'L'.repeat(250), from: '0'.repeat(20) })] }] },
      { op: 'tRename', args: (st) => [pid(st, 0), 'M'.repeat(250)] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 0, slotId: 'c1', subject: ` ${'U'.repeat(250)} `, room: 'R'.repeat(250), teacher: 'T'.repeat(250), bring: [...Array.from({ length: 35 }, (_, i) => `b${i}`), 'x'.repeat(150)] }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 1, slotId: 'c1', subject: 'X', bring: ['z'.repeat(150), ...Array.from({ length: 35 }, (_, i) => `b${i}`)] }, { applyToSubject: true }] },
      { op: 'tDay', args: (st) => [pid(st, 0), 1, { endTime: '1'.repeat(20), bring: Array.from({ length: 31 }, (_, i) => `d${'q'.repeat(i * 5)}`) }] },
      { op: 'tImage', args: (st) => [pid(st, 0), { attachmentId: 'att', mime: 'application/pdf', name: `  ${'B'.repeat(250)}  ` }] },
      { op: 'tImage', args: (st) => [pid(st, 0), { attachmentId: 'att', mime: 'image/webp', name: 'ok' }] },
      { op: 'tSlots', args: (st) => [pid(st, 0), [...st[0].slots!, { id: 'c2', label: 'L'.repeat(250), from: '0'.repeat(20), to: '1'.repeat(20) }]] },
      { op: 'tSlots', args: (st) => [pid(st, 0), [...st[0].slots!, { id: 'c2', label: 'L'.repeat(250), from: '0'.repeat(20), to: '1'.repeat(20) }]] },
      { op: 'tSlots', args: (st) => [pid(st, 0), Array.from({ length: 41 }, (_, i) => slot(`r${i}`))] },
      // The removal marks count: two marked rows + 38 = 40 is the most.
      { op: 'tSlots', args: (st) => [pid(st, 0), Array.from({ length: 38 }, (_, i) => slot(`r${i}`))] },
      { op: 'tSlots', args: (st) => [pid(st, 0), [slot('r0')]] },
      // A plan at 400 lessons: a change is set, a new lesson is not (no id drawn).
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('voll', { createdBy: 'me1', lessons: Array.from({ length: 400 }, (_, i) => lesson(`v${i}`, { weekday: i % 5, slotId: `x${i}` })) })]) },
      { op: 'tLesson', args: ['voll', { weekday: 0, slotId: 'x0', subject: 'geändert' }] },
      { op: 'tLesson', args: ['voll', { weekday: 0, slotId: 'neu', subject: 'zu viel' }] },
      // From a house: a time with a "-" keeps its row; over-long times and ids left out; caps.
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('h', { createdBy: 'me1', slots: [], lessons: [] })]) },
      {
        op: 'tSpace', args: ['h', { spaceId: 'h1', spaceName: `  ${'S'.repeat(250)} `, withDetails: true }, [
          { id: 'k1', subject: 'Kunst', weekday: 3, startTime: '10-00', endTime: '10:45' },
          { id: 'k2', subject: 'Kunst 2', weekday: 4, startTime: '10', endTime: '00-10:45' },
          { id: 'k3', subject: ` ${'U'.repeat(250)} `, weekday: 1, startTime: '08:00', endTime: '08:45', room: 'R'.repeat(250), teacherName: 'T'.repeat(250), status: 'substitution', substituteTeacherName: 'V'.repeat(250), substituteRoom: 'W'.repeat(250), statusNote: 'N'.repeat(600) },
          { id: 'k4', subject: 'Lang', weekday: 2, startTime: '0'.repeat(17), endTime: '08:45' },
          { id: 'K'.repeat(122), subject: 'Id', weekday: 2, startTime: '08:00', endTime: '08:45' },
          { id: 'K'.repeat(121), subject: 'Id', weekday: 2, startTime: '08:00', endTime: '08:45' },
        ]],
      },
      { op: 'tSpace', args: ['h', { spaceId: 'h1', spaceName: 'S', withDetails: false }, Array.from({ length: 41 }, (_, i) => ({ id: `z${i}`, subject: 'Z', weekday: 1, startTime: `${String(i).padStart(2, '0')}:00`, endTime: '23:59' }))] },
      { op: 'tSpace', args: ['h', { spaceId: 'h1', spaceName: 'S', withDetails: false }, Array.from({ length: 401 }, (_, i) => ({ id: `y${i}`, subject: 'Y', weekday: 1, startTime: '08:00', endTime: '08:45' }))] },
      // The four lessons of the first copy stay as removal marks: 396 more is the most.
      { op: 'tSpace', args: ['h', { spaceId: 'h1', spaceName: 'S', withDetails: false }, Array.from({ length: 397 }, (_, i) => ({ id: `y${i}`, subject: 'Y', weekday: 1, startTime: '08:00', endTime: '08:45' }))] },
      { op: 'tSpace', args: ['h', { spaceId: 'h1', spaceName: 'S', withDetails: false }, Array.from({ length: 396 }, (_, i) => ({ id: `y${i}`, subject: 'Y', weekday: 1, startTime: '08:00', endTime: '08:45' }))] },
      { op: 'tSpace', args: ['h', { spaceId: 'h'.repeat(130), spaceName: 'S', withDetails: false }, [{ id: 'e', subject: 'E', weekday: 1, startTime: '08:00', endTime: '08:45' }]] },
      { op: 'tList' },
    ],
  },
  {
    name: 'timetable-cap',
    steps: [
      ...SETUP,
      {
        op: 'raw', key: 'aregoland_group_timetable', value: j([
          plan('old1', { deleted: true, deletedAt: iso(T0 - 61 * DAY) }),
          ...Array.from({ length: 59 }, (_, i) => plan(`c${i}`, { createdAt: iso(T0 - (i % 4) * MIN), slots: [], lessons: [] })),
          plan('mark1', { deleted: true, deletedAt: iso(T0 - 2 * DAY) }),
          plan('mark2', { deleted: true }),
          plan('mark3', { deleted: true, deletedAt: iso(T0 - 3 * DAY) }),
        ]),
      },
      { op: 'tCount', args: ['g1'] },
      { op: 'tCreate', args: ['g1', 'Nummer 60', ME, { slots: [] }] },
      { op: 'tCreate', args: ['g1', 'Nummer 61', ME, { slots: [] }] },
      { op: 'tCreate', args: ['g1', 'Nummer 61', ME] },
      // 4003c: a new plan into a full store is not taken — none of mine is pushed out.
      { op: 'tFull', args: [plan('neu1', { slots: [], lessons: [] })] },
      { op: 'tFull', args: [plan('c3')] },
      { op: 'tReceive', args: [plan('neu1', { slots: [], lessons: [] }), 'a1'] },
      { op: 'tReceive', args: [plan('neu2', { slots: [], lessons: [] }), 'a1'] },
      { op: 'tSynced', args: [plan('neu3', { slots: [], lessons: [] })] },
      { op: 'tReceive', args: [plan('c3', { name: 'bekannt', nameUpdatedAt: S(19) }), 'a1'] },
      { op: 'tRename', args: (st) => [pid(st, 0), 'Erster'] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tCount', args: ['g1'] },
    ],
  },
  {
    name: 'timetable-stored-text',
    steps: [
      ...[null, '', 'kaputt', 'null', '{}', '[5,"x",true]', '[{"id":"a","groupId":"g1","createdAt":5},{"id":"b","groupId":"g1","createdAt":"z"},{"id":"c","groupId":"g1","deleted":0},{"id":"d","groupId":"g1"},{"id":"e","groupId":"g1","createdAt":"y"}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_timetable', value },
        { op: 'tLoad', args: ['g1'] },
        { op: 'tCount', args: ['g1'] },
      ]),
      // Records the writers cannot work on.
      { op: 'raw', key: 'aregoland_group_timetable', value: '[{"id":"a","groupId":"g1"},{"id":"b","groupId":"g1","slots":"xy","lessons":"xy","days":5},{"id":"c","groupId":"g1","slots":[null],"lessons":[null],"days":[null]},{"id":"d","groupId":"g1","slots":[5,"x"],"lessons":[5],"days":[]}]' },
      ...['a', 'b', 'c', 'd'].flatMap((id) => [
        { op: 'tRename', args: [id, 'N'] },
        { op: 'tSettings', args: [id, { source: 'image' }] },
        { op: 'tSlots', args: [id, [slot('s1')]] },
        { op: 'tLesson', args: [id, { weekday: 0, slotId: 's1', subject: 'M' }] },
        { op: 'tLesson', args: [id, { id: 'l1', weekday: 0, slotId: 's1', subject: 'M' }] },
        { op: 'tImage', args: [id, { attachmentId: 'x', mime: 'm', name: 'n' }] },
        { op: 'tDay', args: [id, 1, { bring: ['a'] }] },
        { op: 'tSpace', args: [id, { spaceId: 'h', spaceName: 'H', withDetails: false }, HOUSE.slice(0, 2)] },
        { op: 'tRemoveLesson', args: [id, 'l1'] },
        { op: 'tReceive', args: [plan(id, { lessons: [lesson('l9')], days: [{ weekday: 0, updatedAt: S(0) }] }), 'a1'] },
      ]),
      // Garbled caller input that makes the code throw.
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('p', { lessons: [lesson('l1', { removed: true })] })]) },
      { op: 'tLesson', args: ['p', { weekday: 0, slotId: 's1', subject: 5 }] },
      { op: 'tLesson', args: ['p', { weekday: 0, slotId: 's1', subject: 'M', bring: 'x' }] },
      { op: 'tLesson', args: ['p', { weekday: 0, slotId: 's1', subject: 'M', bring: [5] }] },
      { op: 'tLesson', args: ['p', { weekday: 0, slotId: 's1', subject: 'M', room: 5 }] },
      { op: 'tLesson', args: ['gibts-nicht', { weekday: 0, slotId: 's1', subject: 'M', room: 5 }] },
      { op: 'tLesson', args: ['p', { id: 'l1', weekday: 3, slotId: 's2', subject: 'Wieder' }] },
      { op: 'tSlots', args: ['p', 'x'] },
      { op: 'tSlots', args: ['p', [null]] },
      { op: 'tSlots', args: ['p', [5, 'ab']] },
      { op: 'tImage', args: ['p', { attachmentId: 'x', mime: 'm', name: 5 }] },
      { op: 'tImage', args: ['gibts-nicht', { attachmentId: 'x', mime: 'm', name: 5 }] },
      { op: 'tImage', args: ['p', 0] },
      { op: 'tDay', args: ['p', 1, { endTime: 5 }] },
      { op: 'tDay', args: ['p', 1, { bring: [5] }] },
      { op: 'tDay', args: ['p', 1, null] },
      { op: 'tSettings', args: ['p', null] },
      { op: 'tSpace', args: ['p', null, []] },
      { op: 'tSpace', args: ['gibts-nicht', null, []] },
      { op: 'tSpace', args: ['p', { spaceId: 'h', spaceName: 5, withDetails: false }, []] },
      { op: 'tSpace', args: ['p', { spaceId: 'h', spaceName: 'H', withDetails: true }, [{ id: 'e', subject: 'S', weekday: 1, startTime: 'a', endTime: 'b', room: 5 }]] },
      { op: 'tSpace', args: ['p', { spaceId: 'h', spaceName: 'H', withDetails: false }, [{ id: 'e', subject: 'S', weekday: 1, startTime: 'a', endTime: 'b', room: 5, statusNote: 'x' }]] },
      { op: 'tSpace', args: ['p', { spaceId: 'h', spaceName: 'H', withDetails: false }, 'x'] },
      // A null in the list: the readers throw before or after the match.
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('a'), null]) },
      { op: 'tLoad', args: ['g1'] },
      { op: 'tCount', args: ['g1'] },
      { op: 'tRename', args: ['a', 'x'] },
      { op: 'tRename', args: ['b', 'x'] },
      { op: 'tCreate', args: ['g1', 'x', ME, { slots: [] }] },
      { op: 'tReceive', args: [plan('b'), 'a1'] },
      { op: 'tReceive', args: [plan('a', { name: 'n', nameUpdatedAt: S(5) }), 'a1'] },
      { op: 'tWaits', args: [plan('b'), 'a1'] },
      { op: 'tRefused', args: [plan('b'), 'a1'] },
      { op: 'tRefused', args: [plan('a'), 'a1'] },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'tMove', args: ['g1', 'g2'] },
      { op: 'tDrop', args: ['a'] },
      { op: 'tDrop', args: ['zz'] },
      { op: 'raw', key: 'aregoland_group_timetable', value: '[null,{"id":"a","groupId":"g1"}]' },
      { op: 'tRename', args: ['a', 'x'] },
      { op: 'tMove', args: ['g1', 'g2'] },
      { op: 'tRefused', args: [{}, 'a1'] },
      { op: 'raw', key: 'aregoland_group_timetable', value: '[{"groupId":"g1"},""]' },
      { op: 'tRefused', args: [{}, 'a1'] },
      { op: 'tRefused', args: [null, 'a1'] },
      // A stored plan whose rows and lessons are strings: the merge iterates them.
      { op: 'raw', key: 'aregoland_group_timetable', value: '[{"id":"s","groupId":"g1","slots":"ab","lessons":[],"days":"cd"}]' },
      { op: 'tReceive', args: [plan('s'), 'a1'] },
      { op: 'raw', key: 'aregoland_group_timetable', value: '[{"id":"s","groupId":"g1","slots":[],"lessons":[],"days":[{"weekday":0},"x"],"spaceLink":"x","createdBy":5}]' },
      { op: 'tReceive', args: [plan('s', { days: [{ weekday: 0, updatedAt: S(0) }], spaceLink: { spaceId: 'h', spaceName: 'H', withDetails: true, updatedAt: S(0) }, deleted: true, deletedAt: S(0) }), 'a1'] },
      { op: 'raw', key: 'aregoland_group_timetable', value: '[{"id":"s","groupId":"g1","slots":[],"lessons":[]}]' },
      { op: 'tReceive', args: [plan('s'), 'a1'] },
    ],
  },
  {
    name: 'timetable-group-and-full',
    steps: [
      ...SETUP,
      { op: 'tReceive', args: [plan('ga'), 'a1'] },
      { op: 'tReceive', args: [plan('gb', { groupId: 'g2' }), 'a1'] },
      { op: 'tReceive', args: [plan('gc'), 'a1'] },
      { op: 'tSetPacked', args: ['ga', 'Schwimmzeug', true] },
      { op: 'tSetPacked', args: ['gb', 'Turnbeutel', true] },
      { op: 'tSetWeek', args: ['ga', 'B'] },
      { op: 'tSetWeek', args: ['gb', 'B'] },
      { op: 'tMove', args: ['g1', 'g3'] },
      { op: 'tMove', args: ['g1', 'g3'] },
      { op: 'tMove', args: ['g3', ''] },
      { op: 'tMove', args: ['g3', 'g3'] },
      { op: 'tLoad', args: ['g3'] },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'tGroupRemove', args: ['g3'] },
      { op: 'tGroupRemove', args: ['g3'] },
      { op: 'tPacked', args: ['ga'] },
      { op: 'tPacked', args: ['gb'] },
      { op: 'tWeek', args: ['ga'] },
      { op: 'tWeek', args: ['gb'] },
      // A removal note from my own device: the plan, its ticks and its week go.
      { op: 'tDrop', args: ['gb'] },
      { op: 'tDrop', args: ['gb'] },
      { op: 'tDrop', args: [5] },
      { op: 'tReceive', args: [plan('gd'), 'a1'] },
      { op: 'tDrop', args: ['gd'] },
      { op: 'tReceive', args: [plan('ge'), 'a1'] },
      { op: 'tSetPacked', args: ['ge', 'a', true] },
      // The store refuses: the shelf catches it.
      { op: 'full', on: true },
      { op: 'tCreate', args: ['g1', 'Brett', ME, { slots: [] }] },
      { op: 'tLesson', args: (st) => [pid(st, 0), { weekday: 0, slotId: 's1', subject: 'Neu' }] },
      { op: 'tSetPacked', args: ['ge', 'b', true] },
      { op: 'tSetWeek', args: ['ge', 'B'] },
      { op: 'tLoad', args: ['g1'] },
      { op: 'full', on: false },
      // Nowhere: a record too big for the shelf.
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('big', { name: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'tCreate', args: ['g1', 'nirgends', ME, { slots: [] }] },
      { op: 'tCreate', args: ['g1', 'nirgends', ME] },
      { op: 'tLesson', args: ['big', { weekday: 0, slotId: 's1', subject: 'Neu' }] },
      { op: 'tRename', args: ['big', 'x'] },
      { op: 'tReceive', args: [plan('gf'), 'a1'] },
      { op: 'tMove', args: ['g1', 'g2'] },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'tDrop', args: ['big'] },
      { op: 'tSetPacked', args: ['ge', 'a', false] },
      { op: 'tSetPacked', args: ['big', 'a', true] },
      { op: 'full', on: false },
      { op: 'tCount', args: ['g1'] },
    ],
  },
  {
    name: 'timetable-device-records',
    steps: [
      { op: 'tPacked', args: ['p1'] },
      { op: 'tSetPacked', args: ['p1', 'Schwimmzeug', true] },
      { op: 'tSetPacked', args: ['p1', 'Schwimmzeug', true] },
      { op: 'tSetPacked', args: ['p1', 'Handtuch', true] },
      { op: 'tSetPacked', args: ['10', 'x', true] },
      { op: 'tSetPacked', args: ['2', 'y', true] },
      { op: 'tPacked', args: ['p1'] },
      { op: 'tSetPacked', args: ['p1', 'Schwimmzeug', false] },
      { op: 'tSetPacked', args: ['p1', 'gibts-nicht', false] },
      { op: 'tSetPacked', args: ['p1', 'Handtuch', false] },
      { op: 'tSetPacked', args: ['10', 'x', false] },
      { op: 'tSetPacked', args: ['2', 'y', false] },
      { op: 'tSetPacked', args: ['p9', 'z', false] },
      // Yesterday's ticks are dropped on the first read of the day.
      { op: 'tSetPacked', args: ['p1', 'a', true] },
      { op: 'tPacked', args: ['p1'], now: T0 + DAY },
      { op: 'tPacked', args: ['p1'], now: T0 + DAY },
      ...[
        'kaputt', '', 'null', '5', '[]', '{"tag":"@DAY@"}', '{"tag":"@DAY@","items":null}', '{"tag":"@DAY@","items":[["a"],"b"]}',
        '{"tag":"@DAY@","items":{"p1":"x","p2":[1,"a",null,"b"],"10":["c"],"2":["d"]}}', '{"tag":"2020-01-01","items":{"p1":["a"]}}', '{"items":{"p1":["a"]}}',
      ].flatMap((value) => [
        { op: 'raw', key: 'aregoland_timetable_packed', value },
        { op: 'tPacked', args: ['p2'] },
        { op: 'raw', key: 'aregoland_timetable_packed', value },
        { op: 'tSetPacked', args: ['p3', 'q', true] },
      ]),
      // The chosen week: only „B" is stored.
      { op: 'tWeek', args: ['p1'] },
      { op: 'tSetWeek', args: ['p1', 'A'] },
      { op: 'tSetWeek', args: ['p1', 'B'] },
      { op: 'tSetWeek', args: ['p1', 'B'] },
      { op: 'tSetWeek', args: ['10', 'B'] },
      { op: 'tSetWeek', args: ['2', 'B'] },
      { op: 'tWeek', args: ['p1'] },
      { op: 'tSetWeek', args: ['p1', 'C'] },
      { op: 'tSetWeek', args: ['10', 'A'] },
      { op: 'tSetWeek', args: ['2', 'A'] },
      ...['kaputt', '', 'null', '5', '"B"', '["B","A","B"]', '{"p1":"B","p2":"A","p3":5,"10":"B"}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_timetable_week', value },
        { op: 'tWeek', args: ['p1'] },
        { op: 'raw', key: 'aregoland_timetable_week', value },
        { op: 'tSetWeek', args: ['p4', 'B'] },
        { op: 'raw', key: 'aregoland_timetable_week', value },
        { op: 'tSetWeek', args: ['p1', 'A'] },
      ]),
      // A group's clean-up and a drop read the ticks of today.
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('p1'), plan('p2'), plan('p3', { groupId: 'g2' })]) },
      { op: 'raw', key: 'aregoland_timetable_packed', value: '{"tag":"2020-01-01","items":{"p1":["a"]}}' },
      { op: 'raw', key: 'aregoland_timetable_week', value: '{"p1":"B","p3":"B"}' },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'raw', key: 'aregoland_timetable_packed', value: 'kaputt' },
      { op: 'raw', key: 'aregoland_timetable_week', value: 'kaputt' },
      { op: 'tGroupRemove', args: ['g2'] },
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('p1'), plan('p2', { groupId: 'g2' })]) },
      { op: 'raw', key: 'aregoland_timetable_packed', value: '{"tag":"@DAY@","items":{"p2":["a"],"p1":["b"]}}' },
      { op: 'raw', key: 'aregoland_timetable_week', value: '{"p2":"B"}' },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'tDrop', args: ['p2'] },
      // Plan ids that name members every JavaScript object inherits.
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('toString'), plan('valueOf', { groupId: 'g2' })]) },
      { op: 'raw', key: 'aregoland_timetable_packed', value: '{"tag":"@DAY@","items":{"p1":["b"]}}' },
      { op: 'raw', key: 'aregoland_timetable_week', value: '{"p1":"B"}' },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'tDrop', args: ['valueOf'] },
      { op: 'tPacked', args: ['constructor'] },
      { op: 'tSetPacked', args: ['constructor', 'a', true] },
      { op: 'tSetPacked', args: ['hasOwnProperty', 'a', false] },
      { op: 'tWeek', args: ['toString'] },
      { op: 'tSetWeek', args: ['toString', 'B'] },
      { op: 'tWeek', args: ['toString'] },
      { op: 'tSetWeek', args: ['valueOf', 'A'] },
      { op: 'tSetWeek', args: ['toString', 'A'] },
      { op: 'tSetWeek', args: ['isPrototypeOf', 'A'] },
      // 4003c: own members only — these ids are plan ids like any other.
      { op: 'tPacked', args: ['__proto__'] },
      { op: 'tSetPacked', args: ['__proto__', 'a', true] },
      { op: 'tPacked', args: ['__proto__'] },
      { op: 'tSetPacked', args: ['toString', 'b', true] },
      { op: 'tPacked', args: ['toString'] },
      { op: 'tPacked', args: ['valueOf'] },
      { op: 'tSetPacked', args: ['__proto__', 'a', false] },
      { op: 'tWeek', args: ['__proto__'] },
      { op: 'tSetWeek', args: ['__proto__', 'B'] },
      { op: 'tWeek', args: ['__proto__'] },
      { op: 'tWeek', args: ['constructor'] },
      { op: 'raw', key: 'aregoland_group_timetable', value: j([plan('__proto__'), plan('constructor')]) },
      { op: 'tDrop', args: ['__proto__'] },
      { op: 'tGroupRemove', args: ['g1'] },
      { op: 'tWeek', args: ['__proto__'] },
      { op: 'tPacked', args: ['toString'] },
    ],
  },
];

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

interface PotSpec { applyRemove(id: string): boolean; readState(): unknown[] }

export async function build() {
  // The device's day (`heutigerTag()`) is local time: the zone is fixed.
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('circle-timetable-vectors');
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const tt = await import('../../../src/app/lib/group-timetable');
    const store = await import('../../../src/app/lib/local-store');

    // The pot's spec is module-private; it is caught on its way into the engine's registry.
    let pot: PotSpec | null = null;
    const realMapSet = Map.prototype.set;
    Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
      if (k === 'timetable_plan' && v && typeof v === 'object' && 'applyRemove' in (v as object)) pot = v as PotSpec;
      return realMapSet.call(this, k, v);
    };
    try {
      tt.initTimetableSync();
      for (let k = 0; k < 5 && !pot; k++) await Promise.resolve();
    } finally {
      Map.prototype.set = realMapSet;
    }
    if (!pot) throw new Error('circle-timetable vectors: the pot was not registered');
    const thePot = pot as PotSpec;

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    // A text too long for the file stands as its length and SHA-256.
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    // A value JSON has no text for (a function JavaScript found on the prototype) stands as its type.
    const text = (v: unknown) => {
      if (v === undefined) return null;
      const t = JSON.stringify(v) as string | undefined;
      return t === undefined ? { notJson: typeof v } : rec(t);
    };
    const stored = () => store.readLocalList<Plan>('aregoland_group_timetable');

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        const day = tt.heutigerTag();
        const a = (typeof step.args === 'function' ? step.args(stored()) : step.args ?? []) as unknown[];
        const A = a as [never, never, never, never];
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, (step.value as string).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)).replaceAll('@DAY@', day));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            case 'tList': ret = thePot.readState(); break;
            case 'tLoad': ret = tt.loadTimetablePlans(A[0]); break;
            case 'tCount': ret = tt.timetablePlanCount(A[0]); break;
            case 'tCreate': ret = tt.createTimetablePlan(A[0], A[1], A[2], A[3]); break;
            case 'tRename': ret = tt.renameTimetablePlan(A[0], A[1]); break;
            case 'tSettings': ret = tt.setTimetableSettings(A[0], A[1]); break;
            case 'tSlots': ret = tt.setTimetableSlots(A[0], A[1]); break;
            case 'tLesson': ret = tt.setTimetableLesson(A[0], A[1], A[2]); break;
            case 'tImage': ret = tt.setTimetableImage(A[0], A[1]); break;
            case 'tDay': ret = tt.setTimetableDay(A[0], A[1], A[2]); break;
            case 'tSpace': ret = tt.applyTimetableFromSpace(A[0], A[1], A[2]); break;
            case 'tRemoveLesson': ret = tt.removeTimetableLesson(A[0], A[1]); break;
            case 'tRemove': ret = tt.removeTimetablePlan(A[0]); break;
            case 'tEditors': ret = tt.setTimetableEditors(A[0], A[1], A[2]); break;
            case 'tReceive': ret = tt.applyReceivedTimetablePlan(A[0], A[1]); break;
            case 'tSynced': ret = tt.applySyncedTimetablePlan(A[0]); break;
            case 'tRefused': ret = tt.isTimetablePlanRefused(A[0], A[1]); break;
            case 'tFull': ret = tt.isTimetableStoreFull(A[0]); break;
            case 'tWaits': ret = tt.timetablePlanWaitsForCreator(A[0], A[1]); break;
            case 'tGroupRemove': ret = tt.removeGroupTimetableLocal(A[0]); break;
            case 'tMove': ret = tt.moveGroupTimetableLocal(A[0], A[1]); break;
            case 'tDrop': ret = thePot.applyRemove(A[0]); break;
            case 'tPacked': ret = tt.packedToday(A[0]); break;
            case 'tSetPacked': ret = tt.setPacked(A[0], A[1], A[2]); break;
            case 'tWeek': ret = tt.chosenTimetableWeek(A[0]); break;
            case 'tSetWeek': ret = tt.setChosenTimetableWeek(A[0], A[1]); break;
            default: throw new Error(`circle-timetable vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-timetable vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        // Only this card's events (the distributor's own are not its business).
        const mine = events.filter((t) => t === tt.TIMETABLE_EVENT || t === tt.PACKED_EVENT || t === 'aregoland-circle-pending-changed');
        const { args: _args, ...rest } = step;
        void _args;
        out.push({ ...rest, args: j(a), day, now: clock, ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis timetables aregoland_group_timetable and this device\'s ticks and weeks (card 11 11.31, 2950c/2950x)',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-timetable: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-timetable: no step makes the code throw');
  if (!steps.some((s) => s.op === 'tCreate' && s.ret === 'null')) problems.push('circle-timetable: no create was refused');
  if (!steps.some((s) => s.op === 'tReceive' && s.ret === 'true')) problems.push('circle-timetable: no received plan was taken');
  if (!steps.some((s) => s.op === 'tReceive' && s.ret === 'false')) problems.push('circle-timetable: no received plan was refused');
  if (!steps.some((s) => s.op === 'tDrop' && s.ret === 'true')) problems.push('circle-timetable: no plan was dropped');
  return problems;
}
