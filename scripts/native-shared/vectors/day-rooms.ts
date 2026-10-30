/**
 * Day room-task vectors (N2, card 5 part 7, cover 4024; card 5 5.53, 6.34d):
 * how a room task with a due date becomes a read-only entry in the own
 * calendar, written by the web app's own functions
 * (`calendar-room-tasks-bridge.ts`) —
 *
 *   * the house gradient's colour (`from-<base>-<shade>` → one of the six
 *     calendar colours, a hex colour passed through, `teal` otherwise);
 *   * an own room task and a child's room task as a calendar entry (`null`
 *     without a due date; member order; the title and the due date copied);
 *   * the entry ids `room-task:<house>:<task>` and
 *     `room-task-child:<child>:<house>:<task>` — built, recognised and taken
 *     apart (a task id may hold `:`, the child marker is checked first);
 *
 * with foreign input, since a room task record comes from the house sync:
 * wrong types, lone surrogates, NaN, prototype names, keys that look like
 * the border's marks, nested junk.
 *
 * Each case is the adapter's call — question `q`, the argument text `a`
 * (`day-core.ts` marks; a record crosses through {@link cross}: only the
 * members the rules read, keys that start with U+0000 escaped by one more,
 * containers below the depth the rules look at emptied) — with the web
 * answer `ret` for exactly that crossed value (`{"throws": "TypeError"}` for
 * a TypeError). The adapter puts the record's own title and due date back
 * into the entry the core answers, so a title the crossing escaped or
 * emptied stays the sender's.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_rooms.rs`).
 */
import { installEnv } from './env';
import { foreign } from './day-wire';

type Rec = Record<string, unknown>;
interface Case { q: string; a: string; ret: string }

const j = (v: unknown) => JSON.stringify(v);

/** How deep an id is read: `String()` of an array joins its elements. */
const ID_LEVELS = 16;

/** Only the named members of a record, each crossed at its depth. */
function slim(o: unknown, members: Record<string, number>): unknown {
  if (o === null || typeof o !== 'object') return o;
  const out: Rec = {};
  for (const k of Object.keys(members)) out[k] = foreign((o as Rec)[k], members[k]);
  return out;
}

/** A room task entry as it crosses (the adapter's `crossed`). */
export function cross(entry: unknown, withChild: boolean): unknown {
  if (entry === null || typeof entry !== 'object') return entry;
  const e = entry as Rec;
  const out: Rec = {
    task: slim(e.task, { id: ID_LEVELS, title: 1, dueDate: 1 }),
    space: slim(e.space, { id: ID_LEVELS, color: 1 }),
  };
  if (withChild) out.child = slim(e.child, { childId: ID_LEVELS });
  return out;
}

const deep = (n: number): unknown => { let v: unknown = 'x'; for (let i = 0; i < n; i++) v = [v]; return v; };

export async function build() {
  const env = installEnv('day-rooms-vectors');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const B = await import('../../../src/app/lib/calendar-room-tasks-bridge');

    const cases: Case[] = [];
    const ret = (call: () => unknown): string => {
      try { return dayText({ v: call() }); } catch (e) {
        if (e instanceof TypeError) return j({ throws: 'TypeError' });
        throw e;
      }
    };
    const q = (name: string, args: Rec, call: () => unknown) => { cases.push({ q: name, a: dayText(args), ret: ret(call) }); };

    const values: unknown[] = [
      undefined, null, true, false, 0, -0, 5, 1.5, NaN, Infinity, -Infinity, 1e21, '', ' ', 'x',
      {}, [], ['a'], ['a', null, ['b', undefined]], { length: 1 }, JSON.parse('{"__proto__":"x"}'), { '\u0000u': 1 }, { '\u0000n': 'NaN' },
      deep(3), deep(20), 'toString', 'constructor', '__proto__', '\ud800', '😀',
    ];

    // ── the colour ──────────────────────────────────────────────────────────
    const gradients = [
      'from-blue-600 to-cyan-500', 'from-cyan-600 to-blue-500', 'from-emerald-600 to-teal-500', 'from-gray-600 to-gray-500',
      'from-indigo-600 to-violet-500', 'from-orange-600 to-amber-500', 'from-pink-600 to-rose-500', 'from-purple-600 to-fuchsia-500',
      'from-red-600 to-orange-500', 'from-yellow-500 to-orange-400',
      ...['blue', 'sky', 'cyan', 'teal', 'emerald', 'green', 'lime', 'yellow', 'amber', 'orange', 'red', 'rose', 'pink', 'fuchsia', 'purple',
        'violet', 'indigo', 'gray', 'slate', 'zinc', 'neutral', 'stone', 'black', 'white', 'unknown'].map((b) => `bg-gradient-to-br from-${b}-500 to-x-1`),
      '#3b82f6', '#', '#zzz', ' #fff', 'to-blue-500 from-red-500', 'from-Blue-600', 'from-blue-', 'from-blue-x', 'from-blue600', 'from--1', 'from-1-2',
      'from-from-blue-5', 'from-blue-from-red-5', 'xfrom-teal-1', 'from-blue-٥', 'from-blue-５', 'from-blüe-5', 'from-blue-5\n', 'FROM-blue-5',
      'from-\ud800-5', 'from-blue-\ud800', 'from-tostring-1', 'from-valueof-1', 'from-hasownproperty-1', 'from-proto-1', 'from-ab-0',
      `from-${'a'.repeat(300)}-1`, `${'from-'.repeat(50)}blue-1`,
    ];
    for (const v of [...values, ...gradients]) q('color', { gradient: foreign(v, 1) }, () => B.mapRoomGradientToCalendarColor(v as string));

    // ── the entries ─────────────────────────────────────────────────────────
    const task = (o: Rec = {}): Rec => ({ id: 't1', title: 'Müll rausbringen', dueDate: '2026-10-30', status: 'open', assignedTo: ['me'], ...o });
    const space = (o: Rec = {}): Rec => ({ id: 's1', name: 'Familie', color: 'from-blue-600 to-cyan-500', template: 'family', ...o });
    const child = (o: Rec = {}): Rec => ({ childId: 'c1', name: 'Kim', ...o });
    const entries: unknown[] = [
      undefined, null, 0, 5, '', 'x', true, [], {}, { task: null }, { task: undefined }, { task: 5 }, { task: 'x' }, { task: [] },
      { task: task() }, { task: task(), space: null }, { task: task({ dueDate: undefined }), space: null },
      { task: task(), space: space() }, { task: task(), space: space(), child: child() },
      { task: task({ dueDate: undefined }), space: space() }, { task: task({ dueDate: '' }), space: space() },
      { task: task({ dueDate: null }), space: space() }, { task: task({ dueDate: 0 }), space: space() }, { task: task({ dueDate: NaN }), space: space() },
      { task: task({ dueDate: false }), space: space() }, { task: task({ dueDate: 20261030 }), space: space() },
      { task: task({ dueDate: [] }), space: space() }, { task: task({ dueDate: {} }), space: space() }, { task: task({ dueDate: 'morgen' }), space: space() },
      { task: task({ dueDate: { '\u0000u': 1 } }), space: space() }, { task: task({ dueDate: Infinity }), space: space() },
      { task: task({ title: undefined }), space: space() }, { task: task({ title: null }), space: space() }, { task: task({ title: 5 }), space: space() },
      { task: task({ title: { '\u0000u': 1 } }), space: space() }, { task: task({ title: ['a', 'b'] }), space: space() },
      { task: task({ title: '\ud800x' }), space: space() }, { task: task({ title: '' }), space: space() }, { task: task({ title: NaN }), space: space() },
      { task: task({ id: 'a:b:c' }), space: space({ id: 'h:1' }) }, { task: task({ id: '' }), space: space({ id: '' }) },
      { task: task({ id: undefined }), space: space({ id: undefined }) }, { task: task({ id: null }), space: space({ id: null }) },
      { task: task({ id: 7 }), space: space({ id: 1e21 }) }, { task: task({ id: -0 }), space: space({ id: NaN }) },
      { task: task({ id: ['a', 'b'] }), space: space({ id: [] }) }, { task: task({ id: [null, [1, [undefined, 2]]] }), space: space({ id: {} }) },
      { task: task({ id: { '\u0000u': 1 } }), space: space({ id: true }) }, { task: task({ id: deep(20) }), space: space() },
      { task: task({ id: '\ud800' }), space: space({ id: '😀' }) },
      { task: task(), space: space({ color: undefined }) }, { task: task(), space: space({ color: '' }) }, { task: task(), space: space({ color: 0 }) },
      { task: task(), space: space({ color: 5 }) }, { task: task(), space: space({ color: [] }) }, { task: task(), space: space({ color: {} }) },
      { task: task(), space: space({ color: '#ff0000' }) }, { task: task(), space: space({ color: 'from-lime-400 to-green-500' }) },
      { task: task({ dueDate: '' }), space: space({ color: 5 }) }, { task: task({ dueDate: '' }), space: 5 },
      JSON.parse('{"__proto__":{"task":{"id":"t","dueDate":"2026-10-30"}},"space":{"id":"s"}}'),
      { task: JSON.parse('{"__proto__":{"dueDate":"2026-10-30"},"id":"t"}'), space: space() },
    ];
    for (const e of entries) q('event', { entry: cross(e, false) }, () => B.roomTaskToCalendarEvent(cross(e, false) as never));
    const childEntries: unknown[] = [
      ...entries,
      { task: task(), space: space(), child: undefined }, { task: task(), space: space(), child: null }, { task: task(), space: space(), child: 5 },
      { task: task({ dueDate: '' }), space: space(), child: null }, { task: task(), space: space(), child: child({ childId: 'c:2' }) },
      { task: task(), space: space(), child: child({ childId: undefined }) }, { task: task(), space: space(), child: child({ childId: ['x', 1] }) },
      { task: task(), space: space({ color: 'from-violet-600' }), child: child() }, { task: task(), space: space({ color: [] }), child: child() },
    ];
    for (const e of childEntries) q('childEvent', { entry: cross(e, true) }, () => B.childRoomTaskToCalendarEvent(cross(e, true) as never));

    // ── the ids ─────────────────────────────────────────────────────────────
    const parts: unknown[] = ['s', 'a:b', '', '\ud800', '😀', 0, -0, 1.5, NaN, 1e21, null, undefined, true, [], ['a', ['b', null]], {}, { '\u0000u': 1 }, deep(20)];
    for (const s of parts) for (const t of ['t', 7, undefined]) {
      q('id', { spaceId: foreign(s, ID_LEVELS), taskId: foreign(t, ID_LEVELS) }, () => B.makeRoomTaskEventId(foreign(s, ID_LEVELS) as string, foreign(t, ID_LEVELS) as string));
      q('childId', { childId: foreign(t, ID_LEVELS), spaceId: foreign(s, ID_LEVELS), taskId: foreign(s, ID_LEVELS) },
        () => B.makeRoomTaskChildEventId(foreign(t, ID_LEVELS) as string, foreign(s, ID_LEVELS) as string, foreign(s, ID_LEVELS) as string));
    }
    const ids: unknown[] = [
      ...values,
      'room-task:s:t', 'room-task:s:t:u', 'room-task:s::t', 'room-task::t', 'room-task:s:', 'room-task:s', 'room-task:', 'room-task', 'room-task:\ud800:t',
      'room-task-child:c:s:t', 'room-task-child:c:s:t:u', 'room-task-child:c:s', 'room-task-child::s:t', 'room-task-child:c::t', 'room-task-child:c:s:',
      'room-task-child:', 'room-task-child', 'room-task-childx:c:s:t', 'Room-task:s:t', ' room-task:s:t', 'room-task :s:t', 'xroom-task:s:t',
      'room-task:room-task-child:s:t', 'room-task:😀:😀', 'space-1', 'invite-1', 'sub-1', '1730000000000-abc', 'room-task:s:t\n',
    ];
    for (const v of ids) {
      q('isId', { id: foreign(v, 1) }, () => B.isRoomTaskEventId(v as string));
      q('isChildId', { id: foreign(v, 1) }, () => B.isRoomTaskChildEventId(v as string));
      q('parse', { id: foreign(v, 1) }, () => B.parseRoomTaskEventId(v as string));
      q('parseChild', { id: foreign(v, 1) }, () => B.parseRoomTaskChildEventId(v as string));
    }

    return {
      note: 'Card 5 room tasks in the calendar (4024): each case is the adapter call (question q, argument text a with day-core.ts marks; a room task entry crosses with only the members the rules read, keys that start with U+0000 escaped by one more and containers below the depth the rules read emptied) and the web answer ret for that crossed value ({"throws":"TypeError"}). The adapter puts the record\'s own title and due date back into an answered entry.',
      sources: ['src/app/lib/calendar-room-tasks-bridge.ts', 'src/app/lib/day-core.ts'],
      cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.cases.length < 400) problems.push('day-rooms: fewer cases than written');
  const qs = new Set(doc.cases.map((c) => c.q));
  for (const name of ['color', 'event', 'childEvent', 'id', 'childId', 'isId', 'isChildId', 'parse', 'parseChild']) {
    if (!qs.has(name)) problems.push(`day-rooms: no ${name} case`);
  }
  for (const name of ['event', 'childEvent', 'parse', 'parseChild']) {
    if (!doc.cases.some((c) => c.q === name && c.ret === '{"v":null}')) problems.push(`day-rooms: ${name} never refuses`);
    if (!doc.cases.some((c) => c.q === name && c.ret.startsWith('{"v":{'))) problems.push(`day-rooms: ${name} never accepts`);
  }
  if (!doc.cases.some((c) => c.ret === '{"throws":"TypeError"}')) problems.push('day-rooms: no TypeError case');
  return problems;
}
