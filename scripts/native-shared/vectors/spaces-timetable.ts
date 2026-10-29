/**
 * House timetable vectors (N2, Spaces 6.40, 4003): the lessons of a house
 * `aregoland_timetable_entries` (`timetable.ts`), written by the web app's
 * own functions — every writer step by step (a new entry with the id and
 * stamp spread over the caller's members, a patch that clears members it
 * sets to `undefined` or moves the id, a removal that writes even when
 * nothing went), the house sync's full replacement of ONE house's entries
 * (the other houses' entries and incoming entries of another house, the
 * entries that newly turn cancelled / substitution, an id the store holds
 * twice, ids that are not strings or missing, a house id that is `undefined`),
 * the readers by house, by weekday and by day (the weekend is answered
 * without reading the store, an unreadable day matches nothing), stored
 * texts JavaScript reads in its own way (`JSON.parse` of anything, `[]` only
 * where it throws) and the TypeErrors the callers' `.filter` / `.push` /
 * `.findIndex` then throw, garbage and over-long incoming entries, and a
 * store that refuses (the shelf: the loader reads past it, so a refused write
 * is not seen by the next writer).
 *
 * The clock moves one minute per step. Records the caller builds and every
 * answer are recorded as JSON TEXT — the file sorts object members, the
 * store keeps the writer's order. A caller's members set to `undefined` are
 * named in `undef` (the object gets them after `JSON.parse`).
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core. The committed file was the web app's behaviour
 * from before the switch; since 4003c (the CEO's reader bounds) it is
 * written through the adapters, the bounds changing behaviour on purpose —
 * the core must keep it
 * (`core/tests/vectors_spaces_timetable.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const KEY = 'aregoland_timetable_entries';
const KEYS = [KEY] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const lesson = (id: string, over: Record<string, unknown> = {}) => ({
  id, spaceId: 's1', subject: `Fach ${id}`, teacherId: 't1', teacherName: 'Frau Lehrer', room: 'R1',
  weekday: 1, startTime: '08:00', endTime: '08:45', status: 'normal', updatedAt: iso(T0 - 10 * MIN), createdBy: 'me1', ...over,
});
const input = (over: Record<string, unknown> = {}) => {
  const { id: _id, updatedAt: _u, ...rest } = lesson('x', over);
  return { ...rest, ...over };
};

// The stored texts the loader meets (`null` = no key).
const STORED: (string | null)[] = [
  null, '', 'kaputt', 'null', '5', '"text"', 'true', '{}', '{"filter":1,"push":1}', '[]', '[null]', '[5,"x",true,[]]',
  '[{"id":"a","spaceId":"s1","weekday":1},null]', '[null,{"id":"a","spaceId":"s1","weekday":1}]',
  '[{"id":"a","spaceId":"s1","weekday":"1"},{"id":"b","spaceId":"s1","weekday":1.0},{"id":"c","spaceId":"s1"},{"spaceId":"s2","weekday":1}]',
];

const SCENARIOS: Scenario[] = [
  {
    name: 'timetable-own',
    steps: [
      { op: 'load' },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'add', entry: j(input()) },
      { op: 'add', entry: j(input({ weekday: 2, subject: 'Deutsch', startTime: '09:00', endTime: '09:45' })) },
      { op: 'add', entry: j(input({ spaceId: 's2', subject: 'Musik' })) },
      // The caller's own id and stamp stand where the caller put them, the new values win.
      { op: 'add', entry: j({ updatedAt: 'alt', subject: 'Kunst', id: 'eigene', spaceId: 's1', weekday: 3 }) },
      // A member set to undefined keeps no place; numeric names come first.
      { op: 'add', entry: j({ spaceId: 's1', weekday: 4, subject: 'Sport', 2: 'zwei', 1: 'eins' }), undef: ['statusNote', 'room'] },
      { op: 'add', entry: '{}' },
      { op: 'add', entry: j({ spaceId: 's1', weekday: 5, __proto__x: 1, constructor: 'c' }) },
      { op: 'load' },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'bySpace', spaceId: 's2' },
      { op: 'bySpace', spaceId: 'gibtsnicht' },
      { op: 'bySpace' },
      { op: 'byWeekday', spaceId: 's1', weekday: 1 },
      { op: 'byWeekday', spaceId: 's1', weekday: 2 },
      { op: 'byWeekday', spaceId: 's1', weekday: 'NaN' },
      { op: 'byWeekday', spaceId: 's1', weekday: 'Infinity' },
      { op: 'byWeekday', spaceId: 's1', weekday: -0 },
      // 2026-10-26 is a Monday.
      { op: 'forDay', spaceId: 's1', date: '2026-10-26' },
      { op: 'forDay', spaceId: 's1', date: '2026-10-27' },
      { op: 'forDay', spaceId: 's1', date: '2026-10-30' },
      { op: 'forDay', spaceId: 's1', date: '2026-10-31' },
      { op: 'forDay', spaceId: 's1', date: '2026-11-01' },
      { op: 'forDay', spaceId: 's1', date: 'kaputt' },
      { op: 'forDay', spaceId: 's2', date: '2026-10-26' },
      // Patches: status with substitute, a member cleared with undefined, the id moved.
      { op: 'update', at: 0, patch: j({ status: 'substitution', substituteTeacherId: 't2', substituteTeacherName: 'Herr Vertretung', substituteRoom: 'R9', statusNote: 'krank' }) },
      { op: 'update', at: 0, patch: j({ status: 'normal' }), undef: ['substituteTeacherId', 'substituteTeacherName', 'substituteRoom', 'statusNote'] },
      { op: 'update', at: 1, patch: j({ id: 'umbenannt', spaceId: 's2', extra: [1, 2] }) },
      { op: 'update', at: 1, patch: '{}' },
      { op: 'update', id: 'umbenannt', patch: j({ updatedAt: 'kommt nicht durch' }) },
      { op: 'update', id: 'gibtsnicht', patch: j({ subject: 'x' }) },
      { op: 'update', patch: j({ subject: 'ohne id' }) },
      { op: 'load' },
      { op: 'delete', at: 2 },
      { op: 'delete', id: 'gibtsnicht' },
      { op: 'delete', id: 'umbenannt' },
      { op: 'delete' },
      { op: 'load' },
      // Saving what the caller hands in, as it is.
      { op: 'save', entries: j([lesson('neu1'), { anything: true }, 7]) },
      { op: 'load' },
      { op: 'save', entries: '{"kein":"array"}' },
      { op: 'load' },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'save', entries: '[]' },
      { op: 'delete', id: 'x' },
    ],
  },
  {
    name: 'timetable-replace',
    steps: [
      {
        op: 'raw', key: KEY, value: j([
          lesson('a1'), lesson('b1', { spaceId: 's2' }), lesson('a2', { status: 'cancelled' }), lesson('a3'),
          lesson('a4', { status: 'substitution' }), lesson('b2', { spaceId: 's2', status: 'normal' }), lesson('a5'),
        ]),
      },
      // a1 newly cancelled, a2 back to normal, a3 newly substitution, a4 stays
      // substitution, a5 gone, n1 new and cancelled (not told), b9 of s2 dropped.
      {
        op: 'replace', spaceId: 's1', remote: j([
          lesson('a1', { status: 'cancelled', statusNote: 'Ausfall', updatedAt: iso(T0) }), lesson('a2', { status: 'normal' }),
          lesson('a3', { status: 'substitution', substituteTeacherName: 'Herr V' }), lesson('a4', { status: 'substitution', room: 'R2' }),
          lesson('n1', { status: 'cancelled' }), lesson('b9', { spaceId: 's2', status: 'cancelled' }), lesson('b1', { spaceId: 's2', status: 'cancelled' }),
        ]),
      },
      { op: 'load' },
      { op: 'bySpace', spaceId: 's2' },
      // The same again: nothing newly disrupted.
      { op: 'replace', spaceId: 's1', remote: j([lesson('a1', { status: 'cancelled' }), lesson('n1', { status: 'cancelled' })]) },
      // A status other than the two, a status that is no string, a status missing.
      { op: 'replace', spaceId: 's1', remote: j([lesson('a1', { status: 'verlegt' }), lesson('n1', { status: 5 })]) },
      { op: 'replace', spaceId: 's1', remote: j([lesson('a1', { status: 'cancelled' }), { id: 'n1', spaceId: 's1' }]) },
      { op: 'replace', spaceId: 's1', remote: j([{ id: 'n1', spaceId: 's1', status: 'substitution' }, lesson('a1', { status: 'substitution' })]) },
      { op: 'load' },
      // An id stored twice: the later one counts (a Map); a repeated incoming id is told twice.
      { op: 'raw', key: KEY, value: j([lesson('d', { status: 'cancelled' }), lesson('d', { status: 'normal' }), lesson('b1', { spaceId: 's2' })]) },
      { op: 'replace', spaceId: 's1', remote: j([lesson('d', { status: 'cancelled' }), lesson('d', { status: 'cancelled', room: 'R7' })]) },
      // Ids that are no strings, or missing on both sides.
      { op: 'raw', key: KEY, value: j([{ spaceId: 's1', status: 'normal' }, { id: 5, spaceId: 's1', status: 'normal' }, { id: '5', spaceId: 's1', status: 'normal' }, { id: { o: 1 }, spaceId: 's1', status: 'normal' }, { id: null, spaceId: 's1', status: 'normal' }, { id: false, spaceId: 's1', status: 'normal' }, { id: -0, spaceId: 's1', status: 'normal' }]) },
      { op: 'replace', spaceId: 's1', remote: j([{ spaceId: 's1', status: 'cancelled' }, { id: 5, spaceId: 's1', status: 'cancelled' }, { id: { o: 1 }, spaceId: 's1', status: 'cancelled' }, { id: null, spaceId: 's1', status: 'substitution' }, { id: false, spaceId: 's1', status: 'cancelled' }, { id: 0, spaceId: 's1', status: 'cancelled' }]) },
      { op: 'load' },
      // Garbage in the incoming list: primitives and arrays have no spaceId and go.
      { op: 'replace', spaceId: 's1', remote: j([5, 'x', true, [], {}, { spaceId: 's1' }, { spaceId: ['s1'] }, { spaceId: 1 }]) },
      { op: 'load' },
      // A null in the incoming list throws — after reading the store, before writing.
      { op: 'replace', spaceId: 's1', remote: j([lesson('a1'), null]) },
      { op: 'replace', spaceId: 's1', remote: j([null]) },
      { op: 'load' },
      // A remote that is no array.
      { op: 'replace', spaceId: 's1', remote: '{"0":{"id":"a1","spaceId":"s1"},"length":1}' },
      { op: 'replace', spaceId: 's1', remote: '"[]"' },
      { op: 'replace', spaceId: 's1', remote: '5' },
      { op: 'replace', spaceId: 's1', remote: 'null' },
      { op: 'replace', spaceId: 's1' },
      { op: 'load' },
      // Over-long members: kept as they came (no limit in the web code).
      { op: 'replace', spaceId: 's1', remote: j([lesson('L'.repeat(5000), { subject: 'S'.repeat(20_000), room: '\u{1F600}'.repeat(3000), status: 'cancelled' })]) },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'replace', spaceId: 's1', remote: j([lesson('L'.repeat(5000), { status: 'normal' })]) },
      { op: 'replace', spaceId: 's1', remote: j(Array.from({ length: 300 }, (_, i) => lesson(`f${i}`, { weekday: (i % 5) + 1 }))) },
      { op: 'byWeekday', spaceId: 's1', weekday: 3 },
      // An empty list clears the house; the other house stays.
      { op: 'replace', spaceId: 's1', remote: '[]' },
      { op: 'load' },
      // A house id that is no string: `undefined` matches every entry without one.
      { op: 'raw', key: KEY, value: j([5, 'x', { id: 'o', status: 'normal' }, lesson('k1'), { id: 'p', spaceId: null, status: 'normal' }]) },
      { op: 'replace', remote: j([{ id: 'o', status: 'cancelled' }, lesson('k2'), 7]) },
      { op: 'load' },
      { op: 'replace', spaceId: null, remote: j([{ id: 'p', spaceId: null, status: 'substitution' }]) },
      { op: 'bySpace', spaceId: null },
      { op: 'byWeekday', weekday: 1 },
      { op: 'replace', spaceId: 7, remote: j([{ id: 'z', spaceId: 7 }]) },
      { op: 'load' },
    ],
  },
  {
    name: 'timetable-stored-text',
    steps: STORED.flatMap((value) => [
      { op: 'raw', key: KEY, value },
      { op: 'load' },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'byWeekday', spaceId: 's1', weekday: 1 },
      { op: 'forDay', spaceId: 's1', date: '2026-10-26' },
      { op: 'forDay', spaceId: 's1', date: '2026-10-31' },
      { op: 'forDay', spaceId: 's1', date: 'kaputt' },
      { op: 'update', id: 'a', patch: j({ subject: 'neu' }) },
      { op: 'raw', key: KEY, value },
      { op: 'update', id: 'b', patch: j({ subject: 'neu' }) },
      { op: 'raw', key: KEY, value },
      { op: 'delete', id: 'a' },
      { op: 'raw', key: KEY, value },
      { op: 'replace', spaceId: 's1', remote: j([lesson('a', { status: 'cancelled' })]) },
      { op: 'raw', key: KEY, value },
      { op: 'add', entry: j(input()) },
    ]),
  },
  {
    // 4003c: the house sync's bounds — an over-long member drops its lesson,
    // more than 500 lessons of one house refuse the whole sync, the house id
    // must be a non-empty string; a patch never moves a lesson or its id.
    name: 'timetable-bounds',
    steps: [
      { op: 'raw', key: KEY, value: j([lesson('a1'), lesson('a2', { status: 'normal' }), lesson('b1', { spaceId: 's2' })]) },
      {
        op: 'replace', spaceId: 's1', remote: j([
          lesson('i'.repeat(128), { status: 'cancelled' }), lesson('i'.repeat(129)),
          lesson('s200', { subject: 'S'.repeat(200) }), lesson('s201', { subject: 'S'.repeat(201) }),
          lesson('t201', { teacherName: 'T'.repeat(201) }), lesson('r201', { room: '\u{1F600}'.repeat(101) }), lesson('x201', { extra: 'E'.repeat(201) }),
          lesson('n500', { statusNote: 'N'.repeat(500) }), lesson('n501', { statusNote: 'N'.repeat(501) }),
          lesson('h16', { startTime: '0'.repeat(16) }), lesson('h17', { endTime: '0'.repeat(17) }), lesson('c17', { createdBy: 'C'.repeat(201) }),
          lesson('a2', { status: 'cancelled', substituteTeacherName: 'V'.repeat(201) }), lesson('a1', { status: 'substitution', subject: 5, room: null }),
        ]),
      },
      { op: 'load' },
      // 500 lessons of the house are taken, 501 refuse the sync (the local ones stay, none told).
      { op: 'replace', spaceId: 's1', remote: j(Array.from({ length: 500 }, (_, i) => ({ id: `m${i}`, spaceId: 's1', status: 'normal' }))) },
      { op: 'bySpace', spaceId: 's2' },
      { op: 'replace', spaceId: 's1', remote: j([...Array.from({ length: 501 }, (_, i) => ({ id: `m${i}`, spaceId: 's1', status: 'cancelled' }))]) },
      { op: 'byWeekday', spaceId: 's2', weekday: 1 },
      // Lessons of other houses do not count toward the cap.
      { op: 'replace', spaceId: 's2', remote: j([...Array.from({ length: 600 }, (_, i) => ({ id: `o${i}`, spaceId: 's9' })), lesson('b1', { spaceId: 's2', status: 'cancelled' })]) },
      { op: 'bySpace', spaceId: 's2' },
      // The house id: empty, missing, null, a number — nothing changes, nothing told.
      { op: 'raw', key: KEY, value: j([{ id: 'o', status: 'normal' }, lesson('k1'), { id: 'e', spaceId: '', status: 'normal' }]) },
      { op: 'replace', spaceId: '', remote: j([{ id: 'e', spaceId: '', status: 'cancelled' }]) },
      { op: 'replace', remote: j([{ id: 'o', status: 'cancelled' }]) },
      { op: 'replace', spaceId: null, remote: j([{ id: 'o', spaceId: null, status: 'cancelled' }]) },
      { op: 'replace', spaceId: 7, remote: j([{ id: 'z', spaceId: 7 }]) },
      { op: 'replace', spaceId: '', remote: '5' },
      { op: 'load' },
      // A patch never carries the id or the house.
      { op: 'update', at: 1, patch: j({ id: 'neu', spaceId: 's2', subject: 'bleibt im Haus' }) },
      { op: 'update', at: 1, patch: j({ subject: 'x' }), undef: ['id', 'spaceId'] },
      { op: 'update', id: 'neu', patch: j({ subject: 'gibt es nicht' }) },
      { op: 'load' },
    ],
  },
  {
    name: 'timetable-full',
    steps: [
      { op: 'add', entry: j(input({ subject: 'vorher' })) },
      { op: 'full', on: true },
      // Refused: the write lies on the shelf — the next writer reads past it.
      { op: 'add', entry: j(input({ subject: 'Brett 1' })) },
      { op: 'load' },
      { op: 'add', entry: j(input({ subject: 'Brett 2' })) },
      { op: 'update', at: 0, patch: j({ subject: 'geändert' }) },
      { op: 'replace', spaceId: 's1', remote: j([lesson('r1', { status: 'cancelled' })]) },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'full', on: false },
      { op: 'bySpace', spaceId: 's1' },
      // Too big for the shelf: nowhere.
      { op: 'raw', key: KEY, value: j([lesson('big', { subject: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'add', entry: j(input({ subject: 'nirgends' })) },
      { op: 'delete', id: 'big' },
      { op: 'replace', spaceId: 's1', remote: '[]' },
      { op: 'full', on: false },
      { op: 'bySpace', spaceId: 's1' },
      { op: 'add', entry: j(input({ subject: 'danach' })) },
      { op: 'load' },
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

/** A caller's object: the JSON text, with the members named in `undef` set to `undefined`. */
function callerObject(text: string, undef: unknown): Record<string, unknown> {
  const o = JSON.parse(text) as Record<string, unknown>;
  for (const k of (undef as string[] | undefined) ?? []) o[k] = undefined;
  return o;
}

/** A step's argument that may be absent (`undefined`). */
const arg = (step: Step, k: string) => (k in step ? step[k] : undefined);
const weekdayOf = (v: unknown) => (v === 'NaN' ? NaN : v === 'Infinity' ? Infinity : v);

export async function build() {
  const env = installEnv('spaces-timetable-vectors');
  const restoreClock = installClock();
  const realSet = Storage.prototype.setItem;
  try {
    const tt = await import('../../../src/app/lib/timetable');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    // A text too long for the file stands as its length and SHA-256.
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    // What the app reads — a refused write lies on the shelf. Only where it differs.
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const stored = () => { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; };
    const pickId = (step: Step) => (step.at !== undefined ? stored()[step.at as number]?.id : arg(step, 'id')) as string;

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = T0 + i * MIN;
        i += 1;
        let ret: unknown;
        // The id the step works on, as the web picked it (recorded for the rig).
        let id: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, (step.value as string).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'load': ret = tt.loadTimetableEntries(); break;
            case 'save': ret = tt.saveTimetableEntries(JSON.parse(step.entries as string)); break;
            case 'add': ret = tt.addTimetableEntry(callerObject(step.entry as string, step.undef) as never); break;
            case 'update':
              id = pickId(step);
              ret = tt.updateTimetableEntry(id as string, callerObject(step.patch as string, step.undef) as never);
              break;
            case 'delete':
              id = pickId(step);
              ret = tt.deleteTimetableEntry(id as string);
              break;
            case 'replace': {
              const remote = 'remote' in step ? JSON.parse(step.remote as string) : undefined;
              ret = tt.replaceTimetableForSpace(arg(step, 'spaceId') as string, remote);
              break;
            }
            case 'bySpace': ret = tt.getEntriesBySpace(arg(step, 'spaceId') as string); break;
            case 'byWeekday': ret = tt.getEntriesBySpaceAndWeekday(arg(step, 'spaceId') as string, weekdayOf(step.weekday) as number); break;
            case 'forDay': ret = tt.getEntriesForDay(arg(step, 'spaceId') as string, step.date as string); break;
            default: throw new Error(`spaces-timetable vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('spaces-timetable vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const picked = step.at !== undefined ? { id: id ?? null } : {};
        out.push({ ...step, ...picked, now: clock, ret, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'House timetable aregoland_timetable_entries (Spaces 6.40, 214b; 4003)',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('spaces-timetable: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('spaces-timetable: no step makes the code throw');
  if (!steps.some((s) => s.op === 'replace' && typeof s.ret === 'string' && s.ret !== '[]')) problems.push('spaces-timetable: no replace told a disrupted entry');
  if (!steps.some((s) => s.op === 'forDay' && typeof s.ret === 'string' && s.ret !== '[]')) problems.push('spaces-timetable: no day had lessons');
  return problems;
}
